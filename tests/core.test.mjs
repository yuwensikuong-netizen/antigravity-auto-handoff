import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

import {
  DEFAULT_CONFIG,
  atomicWriteFileSync,
  getDataDir,
  loadConfig,
  normalizeConfig,
  saveConfig,
} from '../src/core/config.mjs';
import {
  cleanChildEnv,
  copyTextToClipboard,
  discoverLanguageServers,
  getConversation,
  listConversations,
  updateConversation,
  getTrajectorySummaries,
  getGeneratorMetadata,
  dispatchNewConversation,
  sendDesktopNotification,
  unwrapWindowsBatchLauncher,
} from '../src/core/ls-client.mjs';
import {
  createContextTracker,
  decodeWorkspacePaths,
} from '../src/core/context-tracker.mjs';
import {
  redactSecrets,
  buildHandoffPackage,
} from '../src/core/handoff-builder.mjs';
import { createHandoffStateMachine } from '../src/core/state-machine.mjs';

function makeTmpDir(prefix = 'agy-handoff-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeJsonl(filePath, records) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    records.map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8',
  );
}

async function startMockHttpServer(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try {
      body = bodyText ? JSON.parse(bodyText) : {};
    } catch {
      body = {};
    }
    const result = await handler(req.url || '', body, req.headers);
    const status = result?.status || 200;
    const data = result?.data ?? {};
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    port: addr.port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// ============================================================================
// 1. config.mjs tests
// ============================================================================
test('config: getDataDir, loadConfig fallback, saveConfig clamping and atomic write', () => {
  const tmpHome = makeTmpDir();
  const prevEnv = process.env.AGY_HANDOFF_HOME;
  try {
    delete process.env.AGY_HANDOFF_HOME;
    assert.equal(
      getDataDir(tmpHome),
      path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff'),
    );

    process.env.AGY_HANDOFF_HOME = path.join(tmpHome, 'custom-env-dir');
    assert.equal(getDataDir(), path.join(tmpHome, 'custom-env-dir'));
    assert.equal(
      getDataDir(tmpHome),
      path.join(tmpHome, '.gemini', 'antigravity', 'auto-handoff'),
    );

    // Missing config -> DEFAULT_CONFIG
    assert.deepEqual(loadConfig(tmpHome), DEFAULT_CONFIG);

    // Corrupted JSON -> safe fallback
    const dataDir = getDataDir(tmpHome);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'config.json'), '{bad json', 'utf8');
    assert.deepEqual(loadConfig(tmpHome), DEFAULT_CONFIG);

    // Save with invalid enum & out-of-range numbers
    const saved = saveConfig(
      {
        mode: 'invalid_mode',
        switchBehavior: 'nope',
        handoffPercent: 200, // clamped to 98
        warnPercent: 97,     // clamped to <= handoffPercent - 5 => 93
        countdownSec: 1,     // clamped to 3
        maxChainDepth: 99,   // clamped to 10
        enabled: false,
      },
      tmpHome,
    );

    assert.equal(saved.enabled, false);
    assert.equal(saved.mode, 'auto');
    assert.equal(saved.switchBehavior, 'navigate');
    assert.equal(saved.handoffPercent, 98);
    assert.equal(saved.warnPercent, 93);
    assert.equal(saved.countdownSec, 3);
    assert.equal(saved.maxChainDepth, 10);

    // Verify warnPercent <= handoffPercent - 5 when handoffPercent is low
    const low = saveConfig({ handoffPercent: 10, warnPercent: 20 }, tmpHome);
    assert.equal(low.handoffPercent, 10);
    assert.equal(low.warnPercent, 5);
    assert.deepEqual(loadConfig(tmpHome), low);

    // Ensure no temp files left behind
    const files = fs.readdirSync(dataDir);
    assert.deepEqual(files, ['config.json']);
  } finally {
    if (prevEnv === undefined) delete process.env.AGY_HANDOFF_HOME;
    else process.env.AGY_HANDOFF_HOME = prevEnv;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. ls-client.mjs tests
// ============================================================================
test('ls-client: discoverLanguageServers filters dead PIDs and sorts by lsVersion & mtimeMs', () => {
  const tmpDir = makeTmpDir();
  try {
    const daemonDir = path.join(tmpDir, 'daemon');
    fs.mkdirSync(daemonDir, { recursive: true });

    // Dead PID (unlikely to exist)
    fs.writeFileSync(
      path.join(daemonDir, 'hub_10001.json'),
      JSON.stringify({ pid: 9999999, httpPort: 10001, httpsPort: 10002, lsVersion: '9.9.9', csrfToken: 'dead' }),
    );

    // Live PID (current test process) - older version
    const oldFile = path.join(daemonDir, 'hub_10002.json');
    fs.writeFileSync(
      oldFile,
      JSON.stringify({ pid: process.pid, httpPort: 10002, httpsPort: 10003, lsVersion: '2.34.0', csrfToken: 't1' }),
    );

    // Live PID - newer version, older mtime
    const newVerFile = path.join(daemonDir, 'hub_10003.json');
    fs.writeFileSync(
      newVerFile,
      JSON.stringify({ pid: process.pid, httpPort: 10003, httpsPort: 10004, lsVersion: '2.35.2', csrfToken: 't2' }),
    );
    const tOld = new Date(Date.now() - 10000);
    fs.utimesSync(newVerFile, tOld, tOld);

    // Live PID - same newer version, newer mtime
    const newestFile = path.join(daemonDir, 'hub_10004.json');
    fs.writeFileSync(
      newestFile,
      JSON.stringify({ pid: process.pid, httpPort: 10004, httpsPort: 10005, lsVersion: '2.35.2', csrfToken: 't3' }),
    );

    const servers = discoverLanguageServers(tmpDir);
    assert.equal(servers.length, 3);
    assert.equal(servers[0].httpPort, 10004);
    assert.equal(servers[1].httpPort, 10003);
    assert.equal(servers[2].httpPort, 10002);
    assert.equal(servers[0].csrfToken, 't3');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ls-client: RPC wrappers and dispatchNewConversation 3-tier fallback + model retry', async () => {
  const rpcCalls = [];
  let failModelOnce = true;

  const mock = await startMockHttpServer((url, body, headers) => {
    rpcCalls.push({ url, body, headers });
    if (url.endsWith('/GetConversation')) {
      return { data: { id: body.conversationId, state: { runState: 'RUN_STATE_IDLE' } } };
    }
    if (url.endsWith('/ListConversations')) {
      return { data: { conversations: [{ id: 'c1' }] } };
    }
    if (url.endsWith('/UpdateConversation')) {
      return { data: { id: body.conversationId, annotations: body.annotations } };
    }
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      assert.equal(headers['x-codeium-csrf-token'], 'csrf-xyz');
      return { data: { trajectorySummaries: {} } };
    }
    if (url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
      return { data: { generatorMetadata: [] } };
    }
    if (url.endsWith('/CreateConversation')) {
      if (failModelOnce && body.model === 'custom-invalid-model') {
        failModelOnce = false;
        return { status: 400, data: { message: 'unknown model' } };
      }
      return { data: { conversation: { id: 'new-cid-rpc-123' } } };
    }
    return { status: 404, data: {} };
  });

  try {
    const server = { httpPort: mock.port, csrfToken: 'csrf-xyz' };
    const conv = await getConversation(server, 'cid-1');
    assert.equal(conv.id, 'cid-1');
    assert.equal((await listConversations(server)).conversations.length, 1);
    assert.equal((await updateConversation(server, 'cid-1', { archived: true })).annotations.archived, true);
    await getTrajectorySummaries(server);
    await getGeneratorMetadata(server, 'cid-1');

    // Tier 1 with custom model failing 400 -> automatic retry without model
    const execCalls = [];
    const mockExec = async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      return { stdout: '', stderr: '' };
    };
    const r1 = await dispatchNewConversation({
      server,
      projectId: 'proj-1',
      title: 'Handoff',
      model: 'custom-invalid-model',
      promptText: 'Continue work',
      copyToClipboard: false,
      desktopNotify: false,
      execFileFn: mockExec,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.tier, 'rpc');
    assert.equal(r1.newConversationId, 'new-cid-rpc-123');
    const createCalls = rpcCalls.filter((c) => c.url.endsWith('/CreateConversation'));
    assert.equal(createCalls.length, 2);
    assert.equal(createCalls[0].body.model, 'custom-invalid-model');
    assert.equal('model' in createCalls[1].body, false);

    // Tier 2 fallback when RPC server is unreachable
    const r2 = await dispatchNewConversation({
      server: { httpPort: 1, csrfToken: 'bad' },
      title: 'Handoff T2',
      model: 'bad-model',
      promptText: 'Continue T2',
      copyToClipboard: false,
      desktopNotify: false,
      agentapiPath: '/mock/agentapi',
      execFileFn: async (cmd, args) => {
        if (cmd === '/mock/agentapi' && args.includes('--model=bad-model')) {
          throw new Error('unsupported model');
        }
        if (cmd === '/mock/agentapi') {
          return { stdout: 'Created conversation 11111111-2222-3333-4444-555555555555\n', stderr: '' };
        }
        throw new Error('unexpected cmd');
      },
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.tier, 'agentapi');
    assert.equal(r2.newConversationId, '11111111-2222-3333-4444-555555555555');

    // Tier 3 fallback when both RPC and agentapi fail
    const clipLog = [];
    const r3 = await dispatchNewConversation({
      server: null,
      promptText: 'Fallback prompt',
      copyToClipboard: true,
      desktopNotify: true,
      agentapiPath: '/mock/agentapi',
      execFileFn: async (cmd, args, opts) => {
        clipLog.push({ cmd, args, input: opts?.input });
        if (cmd === '/mock/agentapi') throw new Error('agentapi down');
        return { stdout: '', stderr: '' };
      },
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.tier, 'clipboard');
    assert.equal(r3.newConversationId, '');
    if (process.platform === 'win32') {
      assert.ok(clipLog.some((c) => c.cmd === 'powershell.exe' && c.input === 'Fallback prompt'));
      assert.ok(clipLog.some((c) => c.cmd === 'powershell.exe' && c.input === undefined));
    } else if (process.platform === 'darwin') {
      assert.ok(clipLog.some((c) => c.cmd === 'pbcopy' && c.input === 'Fallback prompt'));
      assert.ok(clipLog.some((c) => c.cmd === 'osascript'));
    } else {
      assert.ok(clipLog.some((c) => c.cmd === 'xclip' && c.input === 'Fallback prompt'));
      assert.ok(clipLog.some((c) => c.cmd === 'notify-send'));
    }
  } finally {
    await mock.close();
  }
});

test('ls-client: clipboard Tier 3 fallback does not hang 4s when mock xclip spawns daemon holding stdout/stderr', { skip: process.platform !== 'linux' }, async () => {
  const tmpDir = makeTmpDir('agy-xclip-test-');
  const binDir = path.join(tmpDir, 'bin');
  const pidFile = path.join(tmpDir, 'bg.pid');
  const clipOutFile = path.join(tmpDir, 'clip.txt');
  const mockXclip = path.join(binDir, 'xclip');
  const prevPath = process.env.PATH || '';

  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(
      mockXclip,
      [
        `#!${process.execPath}`,
        `const fs = require('node:fs');`,
        `const { spawn } = require('node:child_process');`,
        `let data = '';`,
        `process.stdin.setEncoding('utf8');`,
        `process.stdin.on('data', (c) => { data += c; });`,
        `process.stdin.on('end', () => {`,
        `  fs.writeFileSync(${JSON.stringify(clipOutFile)}, data, 'utf8');`,
        `  const bg = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], {`,
        `    detached: true,`,
        `    stdio: ['ignore', 1, 2],`,
        `  });`,
        `  fs.writeFileSync(${JSON.stringify(pidFile)}, String(bg.pid), 'utf8');`,
        `  bg.unref();`,
        `  process.exit(0);`,
        `});`,
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    fs.chmodSync(mockXclip, 0o755);

    process.env.PATH = `${binDir}:${prevPath}`;

    const startedAt = Date.now();
    const res = await dispatchNewConversation({
      server: null,
      promptText: 'Clipboard fast exit payload',
      copyToClipboard: true,
      desktopNotify: false,
      agentapiPath: path.join(tmpDir, 'nonexistent-agentapi'),
    });
    const elapsedMs = Date.now() - startedAt;

    assert.equal(res.ok, true);
    assert.equal(res.tier, 'clipboard');
    assert.equal(fs.readFileSync(clipOutFile, 'utf8'), 'Clipboard fast exit payload');
    assert.ok(elapsedMs < 1500, `Clipboard fallback hung for ${elapsedMs}ms instead of exiting immediately`);
  } finally {
    process.env.PATH = prevPath;
    try {
      const bgPid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      if (Number.isInteger(bgPid) && bgPid > 0) process.kill(bgPid, 'SIGKILL');
    } catch {
      // Child already exited
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. context-tracker.mjs tests
// ============================================================================
test('context-tracker: tail offset>0 fragment drop, CHECKPOINT reset, subagent dual check & RPC throttling', async () => {
  const agyDir = makeTmpDir('agy-tracker-');
  const mainCid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const subCidByHead = '11111111-2222-3333-4444-555555555555';
  const subCidByParent = '22222222-2222-3333-4444-555555555555';

  let stepCountFromServer = 10;
  let genMetaCalls = 0;

  const mock = await startMockHttpServer((url, body) => {
    if (url.endsWith('/GetConversation')) {
      if (body.conversationId === subCidByParent) {
        return {
          data: {
            id: subCidByParent,
            metadata: { parentConversationId: mainCid, projectId: 'p1' },
            state: { runState: 'RUN_STATE_IDLE' },
          },
        };
      }
      return {
        data: {
          id: body.conversationId,
          metadata: { projectId: 'proj-main' },
          annotations: { title: 'Main Title' },
          state: { runState: 'RUN_STATE_RUNNING' },
        },
      };
    }
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        data: {
          trajectorySummaries: {
            [mainCid]: {
              summary: 'Summary Title',
              stepCount: stepCountFromServer,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              workspaces: [{ workspaceFolderAbsoluteUri: 'file:///workspace/demo-app' }],
            },
          },
        },
      };
    }
    if (url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
      genMetaCalls++;
      return {
        data: {
          generatorMetadata: [
            {
              stepIndices: [1, 2],
              chatModel: {
                responseModel: 'gemini-4-hydrogen-high',
                usage: { inputTokens: '5000', cacheReadTokens: '95000', outputTokens: '400' },
                chatStartMetadata: {
                  contextWindowMetadata: {
                    estimatedTokensUsed: 120000,
                    maxContextTokens: 200000,
                  },
                },
              },
            },
          ],
        },
      };
    }
    return { status: 404 };
  });

  try {
    const server = { httpPort: mock.port, csrfToken: 'tok' };
    const tracker = createContextTracker({ geminiAntigravityDir: agyDir });

    // Create > 80KB transcript.jsonl so tail read uses offset > 0 and drops first partial line
    const bigLines = [
      { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>Build feature X</USER_REQUEST>' },
    ];
    for (let i = 1; i <= 50; i++) {
      bigLines.push({
        step_index: i,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'DONE',
        content: 'x'.repeat(1800),
      });
    }
    // Put a valid PLANNER_RESPONSE near end
    bigLines.push({
      step_index: 51,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-hydrogen-high',
      input_tokens: 10000,
      cache_read_tokens: 170000,
      output_tokens: 500,
      content: 'Working on it.',
    });
    const mainTranscript = path.join(agyDir, 'brain', mainCid, '.system_generated', 'logs', 'transcript.jsonl');
    writeJsonl(mainTranscript, bigLines);

    const snap1 = await tracker.getSessionSnapshot(mainCid, server);
    assert.equal(snap1.exists, true);
    assert.equal(snap1.isSubagent, false);
    assert.equal(snap1.runState, 'RUN_STATE_RUNNING');
    assert.equal(snap1.projectId, 'proj-main');
    assert.equal(snap1.title, 'Main Title');
    assert.deepEqual(snap1.workspacePaths, ['/workspace/demo-app']);
    assert.equal(snap1.usedTokens, 180000); // max(120000, 10000+170000)
    assert.equal(snap1.maxTokens, 200000);
    assert.equal(snap1.percent, 90);
    assert.equal(snap1.stepCacheHitPercent, 94.4);
    assert.equal(snap1.sessionCacheHitPercent, 94.4);
    assert.equal(snap1.compactedRecently, false);
    assert.equal(genMetaCalls, 1);

    // Same stepCount -> getGeneratorMetadata should be throttled (not called again)
    await tracker.getSessionSnapshot(mainCid, server);
    assert.equal(genMetaCalls, 1);

    // Changed stepCount -> fetches genMeta again
    stepCountFromServer = 11;
    await tracker.getSessionSnapshot(mainCid, server);
    assert.equal(genMetaCalls, 2);

    // Append CHECKPOINT after PLANNER_RESPONSE -> compactedRecently transient reset
    fs.appendFileSync(
      mainTranscript,
      JSON.stringify({ step_index: 52, source: 'SYSTEM', type: 'CHECKPOINT', content: 'Compacted' }) + '\n',
    );
    const snapCompact = await tracker.getSessionSnapshot(mainCid, server);
    assert.equal(snapCompact.compactedRecently, true);
    assert.equal(snapCompact.usedTokens, 0);
    assert.equal(snapCompact.percent, 0);

    // Subagent detection 1: transcript head without USER_INPUT and with [Message] timestamp=
    writeJsonl(
      path.join(agyDir, 'brain', subCidByHead, '.system_generated', 'logs', 'transcript.jsonl'),
      [
        {
          step_index: 0,
          source: 'SYSTEM',
          type: 'SYSTEM_MESSAGE',
          content: '[Message] timestamp=2026-11-26T09:00:00Z sender=main content=do work',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          model: 'gemini-4-hydrogen-high',
          input_tokens: 1000,
          cache_read_tokens: 0,
          output_tokens: 100,
        },
      ],
    );
    const subHeadSnap = await tracker.getSessionSnapshot(subCidByHead, server);
    assert.equal(subHeadSnap.isSubagent, true);
    assert.equal(subHeadSnap.subagentReason, 'transcript_system_message_head');

    // Subagent detection 2: GetConversation metadata.parentConversationId
    writeJsonl(
      path.join(agyDir, 'brain', subCidByParent, '.system_generated', 'logs', 'transcript.jsonl'),
      [{ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>Delegate</USER_REQUEST>' }],
    );
    const subParentSnap = await tracker.getSessionSnapshot(subCidByParent, server);
    assert.equal(subParentSnap.isSubagent, true);
    assert.ok(subParentSnap.subagentReason.includes(mainCid));
  } finally {
    await mock.close();
    fs.rmSync(agyDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. handoff-builder.mjs tests
// ============================================================================
test('handoff-builder: redactSecrets, transcript_full merge, carriedTail(3), modifiedFiles, git status & Dead Ends', () => {
  const tmpRoot = makeTmpDir('agy-builder-');
  const agyDir = path.join(tmpRoot, 'agy');
  const dataDir = path.join(tmpRoot, 'data');
  const repoDir = path.join(tmpRoot, 'repo');
  const cid = 'abcdef12-3456-7890-abcd-ef1234567890';

  try {
    // Prepare a real temporary git repo with one untracked/modified file
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoDir, 'dirty.txt'), 'hello\n', 'utf8');

    const logsDir = path.join(agyDir, 'brain', cid, '.system_generated', 'logs');
    // Truncated transcript.jsonl (4 turns so carriedTail keeps last 3)
    writeJsonl(path.join(logsDir, 'transcript.jsonl'), [
      {
        step_index: 0,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Task Turn 1: initial goal sk-secret1234567890abcdef</USER_REQUEST><ADDITIONAL_METADATA>ignore</ADDITIONAL_METADATA>',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Answer Turn 1',
      },
      {
        step_index: 2,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Task Turn 2 with ghp_123456789012345678901234</USER_REQUEST>',
      },
      {
        step_index: 3,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Answer Turn 2',
        tool_calls: [{ name: 'write_file', args: { Path: '/tmp/a.js' } }],
      },
      {
        step_index: 4,
        source: 'MODEL',
        type: 'RUN_COMMAND',
        status: 'ERROR',
        error: 'Command failed with AIzaSyDUMMYKEY1234567890123456',
      },
      {
        step_index: 5,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Task Turn 3: Bearer my.jwt.token-123</USER_REQUEST>',
      },
      {
        step_index: 6,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Answer Turn 3 <truncated>',
      },
      {
        step_index: 7,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Task Turn 4: ANTIGRAVITY_CSRF_TOKEN=super-secret-csrf</USER_REQUEST>',
      },
      {
        step_index: 8,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Answer Turn 4',
        tool_calls: [{ name: 'edit_file', args: { Path: '/tmp/b.js' } }],
      },
    ]);

    // Full transcript overrides step 6
    writeJsonl(path.join(logsDir, 'transcript_full.jsonl'), [
      {
        step_index: 6,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Answer Turn 3 FULL UNTRUNCATED',
      },
    ]);

    const pkg = buildHandoffPackage({
      conversationId: cid,
      title: 'Demo Session',
      projectId: 'proj-99',
      model: 'gemini-4-hydrogen-high',
      workspacePaths: [repoDir, '/nonexistent/dir/skipped'],
      geminiAntigravityDir: agyDir,
      dataDir,
    });

    assert.equal(pkg.summary.userTurns, 4);
    assert.deepEqual(pkg.summary.modifiedFiles, ['/tmp/a.js', '/tmp/b.js']);
    assert.equal(pkg.summary.errorsCount, 1);
    assert.ok(fs.existsSync(pkg.archivePath));

    // Secret redaction checks
    assert.equal(pkg.promptText.includes('sk-secret1234567890abcdef'), false);
    assert.equal(pkg.promptText.includes('ghp_123456789012345678901234'), false);
    assert.equal(pkg.promptText.includes('AIzaSyDUMMYKEY1234567890123456'), false);
    assert.equal(pkg.promptText.includes('my.jwt.token-123'), false);
    assert.equal(pkg.promptText.includes('super-secret-csrf'), false);
    assert.ok(pkg.promptText.includes('[REDACTED]'));

    // transcript_full overlay check
    assert.ok(pkg.promptText.includes('Answer Turn 3 FULL UNTRUNCATED'));
    assert.equal(pkg.promptText.includes('Answer Turn 3 <truncated>'), false);

    // carriedTail keeps only last 3 turns (Turn 2, 3, 4) in Section 2
    const tailSection = pkg.promptText.split('## 2. 最近 3 轮对话原话尾巴')[1].split('## 3.')[0];
    assert.equal(tailSection.includes('Answer Turn 1'), false);
    assert.ok(tailSection.includes('Answer Turn 2'));
    assert.ok(tailSection.includes('Answer Turn 3 FULL UNTRUNCATED'));
    assert.ok(tailSection.includes('Answer Turn 4'));

    // Git status & metadata stripped
    assert.ok(pkg.promptText.includes('dirty.txt'));
    assert.equal(pkg.promptText.includes('<ADDITIONAL_METADATA>'), false);
    assert.ok(redactSecrets('sk-1234567890abcdef1234').includes('[REDACTED]'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. state-machine.mjs tests (all 4 loop guards + locks + simulation)
// ============================================================================
test('state-machine: 4-guard anti-loop, O_CREAT|O_EXCL lock & stale lock recovery, simulation, typing pause', () => {
  const dataDir = makeTmpDir('agy-sm-');
  let now = 1_000_000;
  const nowFn = () => now;

  try {
    const sm = createHandoffStateMachine({ dataDir, nowFn });
    const cfg = { ...DEFAULT_CONFIG, warnPercent: 75, handoffPercent: 85, countdownSec: 8, maxChainDepth: 2 };

    // 1. Disabled & Subagent blocks
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 95 }, { ...cfg, enabled: false }).phase, 'disabled');
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 95, isSubagent: true }, cfg).phase, 'subagent_blocked');

    // 2. Idle -> Warn -> Waiting Idle -> Typing Pause -> Countdown -> Ready
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 50, runState: 'RUN_STATE_IDLE' }, cfg).phase, 'idle');
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 78, runState: 'RUN_STATE_IDLE' }, cfg).phase, 'warn');
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_RUNNING' }, cfg).phase, 'waiting_idle');

    // Start countdown when idle
    const cd1 = sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(cd1.phase, 'countdown');
    assert.equal(cd1.countdownLeftSec, 8);

    // Advance 3s -> 5s left
    now += 3000;
    const cd2 = sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(cd2.countdownLeftSec, 5);

    // User typing pauses countdown
    sm.setUserTyping('c1', true);
    now += 10_000; // 10s passes while typing
    const paused = sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(paused.phase, 'typing_paused');
    assert.equal(paused.pausedByTyping, true);

    // Resume typing -> still 5s left
    sm.setUserTyping('c1', false);
    const resumed = sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(resumed.phase, 'countdown');
    assert.equal(resumed.countdownLeftSec, 5);

    // Advance 5s -> ready_to_handoff
    now += 5000;
    const ready = sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(ready.phase, 'ready_to_handoff');
    assert.equal(ready.canTrigger, true);

    // 3. Atomic O_CREAT | O_EXCL lock + stale (>120s) recovery
    const lock1 = sm.acquireExecutionLock('c1');
    assert.equal(lock1.ok, true);
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg).phase, 'cooldown_or_locked');
    const lockDup = sm.acquireExecutionLock('c1');
    assert.equal(lockDup.ok, false);
    assert.equal(lockDup.reason, 'lock_exists');

    // Advance 121s -> stale lock can be recovered
    now += 121_000;
    const lockReclaimed = sm.acquireExecutionLock('c1');
    assert.equal(lockReclaimed.ok, true);
    sm.releaseExecutionLock('c1');

    // Record handoff success c1 -> c2 (unattendedChainDepth = 1)
    sm.recordHandoffSuccess({
      oldConversationId: 'c1',
      newConversationId: 'c2',
      manual: false,
      floorTokens: 140_000,
      archivePath: '/tmp/arch1.md',
    });
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 95 }, cfg).phase, 'cooldown_or_locked');
    // Second acquire fails without forceManual, succeeds with forceManual
    assert.equal(sm.acquireExecutionLock('c1').ok, false);
    assert.equal(sm.acquireExecutionLock('c1', { forceManual: true }).ok, true);
    sm.releaseExecutionLock('c1');

    // 4. Child floor_guard: floor=140k + 40k headroom = 180k / 200k = 90% effectiveThresholdPercent
    const lowThresholdCfg = { ...cfg, warnPercent: 50, handoffPercent: 60 };
    const fg = sm.evaluate(
      { conversationId: 'c2', usedTokens: 170_000, maxTokens: 200_000, percent: 85, runState: 'RUN_STATE_IDLE' },
      lowThresholdCfg,
    );
    assert.equal(fg.phase, 'floor_guard');
    assert.equal(fg.effectiveThresholdPercent, 90);

    // c2 reaches >= 90% -> succeeds to c3 (unattendedChainDepth = 2 == maxChainDepth)
    sm.recordHandoffSuccess({
      oldConversationId: 'c2',
      newConversationId: 'c3',
      manual: false,
      floorTokens: 60_000,
      archivePath: '/tmp/arch2.md',
    });

    // c3 hits chain_limit because unattendedChainDepth == 2
    const cl = sm.evaluate(
      { conversationId: 'c3', usedTokens: 180_000, maxTokens: 200_000, percent: 90, runState: 'RUN_STATE_IDLE' },
      cfg,
    );
    assert.equal(cl.phase, 'chain_limit');
    assert.equal(cl.chainDepth, 2);

    // Real user input in c3 resets unattendedChainDepth!
    const afterUser = sm.evaluate(
      {
        conversationId: 'c3',
        usedTokens: 180_000,
        maxTokens: 200_000,
        percent: 90,
        runState: 'RUN_STATE_IDLE',
        hasRealUserInput: true,
      },
      cfg,
    );
    assert.equal(afterUser.phase, 'countdown');

    // Lineage check
    const lin = sm.getLineage('c3');
    assert.deepEqual(lin.ancestors, ['c1', 'c2']);
    assert.equal(lin.chainDepth, 2);

    // Simulation mode does not break real locks and auto-cleans
    sm.startSimulation('c-sim', 5);
    const sim1 = sm.evaluate({ conversationId: 'c-sim', percent: 10, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(sim1.phase, 'countdown');
    assert.equal(sim1.simulationActive, true);
    assert.equal(sim1.countdownLeftSec, 5);
    now += 6000;
    const simDone = sm.evaluate({ conversationId: 'c-sim', percent: 10, runState: 'RUN_STATE_IDLE' }, cfg);
    assert.equal(simDone.phase, 'idle');
    assert.equal(simDone.simulationActive, false);

    // Cancel & Snooze
    sm.evaluate({ conversationId: 'c-cancel', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg);
    sm.cancelCountdown('c-cancel');
    assert.equal(sm.evaluate({ conversationId: 'c-cancel', percent: 90 }, cfg).phase, 'cooldown_or_locked');

    sm.snooze('c-snooze', 60_000);
    assert.equal(sm.evaluate({ conversationId: 'c-snooze', percent: 90 }, cfg).phase, 'cooldown_or_locked');
    now += 61_000;
    assert.equal(sm.evaluate({ conversationId: 'c-snooze', percent: 90, runState: 'RUN_STATE_IDLE' }, cfg).phase, 'countdown');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Windows compatibility regression tests (cross-platform + win32 live)
// ============================================================================
test('config & state-machine: normalizeConfig export, BOM JSON, Windows EPERM rename retry & reserved CID lock', () => {
  const tmpRoot = makeTmpDir('agy-win-cfg-');
  try {
    // Direct normalizeConfig export (whitespace string, invalid enum, range invariants)
    const norm = normalizeConfig({
      enabled: false,
      mode: 'bogus',
      handoffPercent: '   ',
      warnPercent: 95,
      countdownSec: '12.6',
      maxChainDepth: 0,
    });
    assert.equal(norm.enabled, false);
    assert.equal(norm.mode, 'auto');
    assert.equal(norm.handoffPercent, DEFAULT_CONFIG.handoffPercent);
    assert.equal(norm.warnPercent, DEFAULT_CONFIG.handoffPercent - 5);
    assert.equal(norm.countdownSec, 13);
    assert.equal(norm.maxChainDepth, 1);

    // UTF-8 BOM in config.json (Notepad / PS 5.1)
    const dataDir = getDataDir(tmpRoot);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      `\uFEFF${JSON.stringify({ mode: 'notify', handoffPercent: 80, warnPercent: 70 })}\r\n`,
      'utf8',
    );
    const loaded = loadConfig(tmpRoot);
    assert.equal(loaded.mode, 'notify');
    assert.equal(loaded.handoffPercent, 80);
    assert.equal(loaded.warnPercent, 70);

    // atomicWriteFileSync retries transient EPERM/EBUSY and leaves no temp files
    const targetFile = path.join(dataDir, 'atomic-retry.json');
    let renameAttempts = 0;
    atomicWriteFileSync(targetFile, '{"ok":true}\n', {
      maxAttempts: 4,
      renameSyncFn(src, dst) {
        renameAttempts += 1;
        if (renameAttempts < 3) {
          const err = new Error('transient Windows AV lock');
          err.code = renameAttempts === 1 ? 'EPERM' : 'EBUSY';
          throw err;
        }
        fs.renameSync(src, dst);
      },
    });
    assert.equal(renameAttempts, 3);
    assert.equal(fs.readFileSync(targetFile, 'utf8'), '{"ok":true}\n');
    assert.equal(fs.readdirSync(dataDir).some((f) => f.includes('.tmp.')), false);

    // atomicWriteFileSync cleans up temp file when all retries fail
    const failingFile = path.join(dataDir, 'atomic-fail.json');
    assert.throws(
      () =>
        atomicWriteFileSync(failingFile, '{"fail":true}\n', {
          maxAttempts: 2,
          renameSyncFn() {
            const err = new Error('persistent lock');
            err.code = 'EACCES';
            throw err;
          },
        }),
      /persistent lock/,
    );
    assert.equal(fs.readdirSync(dataDir).some((f) => f.includes('.tmp.')), false);

    // state-machine: BOM ledger.json & Windows reserved device names (CON, NUL)
    const smDir = path.join(tmpRoot, 'sm');
    fs.mkdirSync(smDir, { recursive: true });
    fs.writeFileSync(
      path.join(smDir, 'ledger.json'),
      `\uFEFF${JSON.stringify({ version: 1, sessions: { c1: { conversationId: 'c1', handoffCompleted: true } } })}\r\n`,
      'utf8',
    );
    const sm = createHandoffStateMachine({ dataDir: smDir });
    assert.equal(sm.evaluate({ conversationId: 'c1', percent: 95 }, DEFAULT_CONFIG).phase, 'cooldown_or_locked');

    const conLock = sm.acquireExecutionLock('CON');
    assert.equal(conLock.ok, true);
    assert.ok(path.basename(conLock.lockPath).startsWith('_CON'));
    sm.releaseExecutionLock('CON');
    assert.equal(fs.existsSync(conLock.lockPath), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('context-tracker & handoff-builder: Windows file:/// URIs, CRLF+BOM transcripts, Chinese git status & PS secret redaction', async () => {
  // 1. decodeWorkspacePaths handles Windows drive URIs, percent-encoded colons/Unicode, UNC, localhost, and POSIX URIs
  const decoded = decodeWorkspacePaths([
    { workspaceFolderAbsoluteUri: 'file:///c:/Users/Alice/Documents/muse-agent-data' },
    { workspaceFolderAbsoluteUri: 'file:///c%3A/Users/Alice/Documents/muse-agent-data' }, // duplicate
    { workspaceFolderAbsoluteUri: 'file:///C%3A/Users/My%20Project/%E4%B8%AD%E6%96%87' },
    { workspaceFolderAbsoluteUri: 'file:///D:/' },
    { workspaceFolderAbsoluteUri: 'file://localhost/e:/repo' },
    { workspaceFolderAbsoluteUri: 'file://fileserver/share/my%20repo' },
    { workspaceFolderAbsoluteUri: 'file:///workspace/demo-app' },
    'D:\\antigravity-auto-handoff',
  ]);
  assert.deepEqual(decoded, [
    'c:\\Users\\Alice\\Documents\\muse-agent-data',
    'C:\\Users\\My Project\\中文',
    'D:\\',
    'e:\\repo',
    '\\\\fileserver\\share\\my repo',
    '/workspace/demo-app',
    'D:\\antigravity-auto-handoff',
  ]);

  // 2. End-to-end: Windows URI -> decodeWorkspacePaths -> git status --short with Chinese filename + CRLF/BOM transcript
  const tmpRoot = makeTmpDir('agy-win-ctx-');
  const agyDir = path.join(tmpRoot, 'agy');
  const dataDir = path.join(tmpRoot, 'data');
  const repoDir = path.join(tmpRoot, 'repo 中文');
  const cid = '99999999-aaaa-bbbb-cccc-dddddddddddd';

  try {
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore', windowsHide: true });
    fs.writeFileSync(path.join(repoDir, '中文状态.txt'), 'hello\r\n', 'utf8');

    const repoFileUri =
      process.platform === 'win32'
        ? `file:///${repoDir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `${d}%3A`)}`
        : `file://${repoDir}`;
    const decodedRepoPaths = decodeWorkspacePaths([{ workspaceFolderAbsoluteUri: repoFileUri }]);
    assert.equal(fs.existsSync(decodedRepoPaths[0]), true);

    const logsDir = path.join(agyDir, 'brain', cid, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    // Write BOM + CRLF transcript with >5KB line-0 USER_INPUT and Windows modified path + PowerShell secret
    const longPadding = '进度说明'.repeat(1400);
    const records = [
      {
        step_index: 0,
        type: 'USER_INPUT',
        content: `<USER_REQUEST>修复 Windows 路径 ${longPadding} $env:ANTIGRAVITY_CSRF_TOKEN="win-secret-123"</USER_REQUEST>`,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-hydrogen-high',
        input_tokens: 4000,
        cache_read_tokens: 36000,
        output_tokens: 200,
        content: '正在修改 C:\\Users\\Alice\\project\\app.mjs 并设置 set "ANTIGRAVITY_CSRF_TOKEN=cmd-secret-456"',
        tool_calls: [{ name: 'edit_file', args: { Path: 'C:\\Users\\Alice\\project\\app.mjs' } }],
      },
    ];
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      '\uFEFF' + records.map((r) => JSON.stringify(r)).join('\r\n') + '\r\n',
      'utf8',
    );

    const tracker = createContextTracker({ geminiAntigravityDir: agyDir });
    const snap = await tracker.getSessionSnapshot(cid, null);
    assert.equal(snap.exists, true);
    assert.equal(snap.isSubagent, false);
    assert.equal(snap.userInputCount, 1);
    assert.equal(snap.usedTokens, 40000);

    const pkg = buildHandoffPackage({
      conversationId: cid,
      title: 'Windows Unicode Git Test',
      workspacePaths: decodedRepoPaths,
      geminiAntigravityDir: agyDir,
      dataDir,
    });
    assert.ok(pkg.promptText.includes('中文状态.txt'), 'Expected unescaped Chinese filename in git status');
    assert.equal(pkg.promptText.includes('\\344\\270\\255'), false, 'git status should not octal-escape UTF-8');
    assert.deepEqual(pkg.summary.modifiedFiles, ['C:\\Users\\Alice\\project\\app.mjs']);
    assert.ok(pkg.promptText.includes('C:\\Users\\Alice\\project\\app.mjs'));
    assert.equal(pkg.promptText.includes('win-secret-123'), false);
    assert.equal(pkg.promptText.includes('cmd-secret-456'), false);
    assert.ok(redactSecrets('$env:ANTIGRAVITY_CSRF_TOKEN="abc123"').includes('[REDACTED]'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ls-client: unwrapWindowsBatchLauncher, direct .exe Tier 2, cmd.exe safety guard, PS StreamReader clipboard & Toast AUMID', async () => {
  const tmpDir = makeTmpDir('agy-win-ls-');
  try {
    // 1. Unwrap real Antigravity agentapi.bat format
    const realBat = path.join(tmpDir, 'agentapi.bat');
    fs.writeFileSync(
      realBat,
      '@echo off\r\n"C:\\Users\\Alice\\AppData\\Local\\Programs\\antigravity\\resources\\bin\\language_server.exe" agentapi %*\r\n',
      'utf8',
    );
    const unwrappedReal = unwrapWindowsBatchLauncher(realBat);
    assert.deepEqual(unwrappedReal, {
      command: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\antigravity\\resources\\bin\\language_server.exe',
      prefixArgs: ['agentapi'],
    });

    // 2. Unwrap %~dp0 relative launcher
    const dp0Bat = path.join(tmpDir, 'bin', 'agentapi.cmd');
    fs.mkdirSync(path.dirname(dp0Bat), { recursive: true });
    fs.writeFileSync(dp0Bat, '@echo off\r\n"%~dp0..\\resources\\bin\\language_server.exe" agentapi %*\r\n', 'utf8');
    const unwrappedDp0 = unwrapWindowsBatchLauncher(dp0Bat);
    assert.ok(unwrappedDp0);
    assert.ok(unwrappedDp0.command.endsWith(path.join('resources', 'bin', 'language_server.exe')));
    assert.deepEqual(unwrappedDp0.prefixArgs, ['agentapi']);

    // 3. Do NOT unwrap empty or complex multi-line batch files
    const emptyBat = path.join(tmpDir, 'empty.bat');
    fs.writeFileSync(emptyBat, '@echo off\r\n', 'utf8');
    assert.equal(unwrapWindowsBatchLauncher(emptyBat), null);

    const complexBat = path.join(tmpDir, 'complex.bat');
    fs.writeFileSync(complexBat, '@echo off\r\nset FOO=1\r\n"C:\\tool.exe" %*\r\n', 'utf8');
    assert.equal(unwrapWindowsBatchLauncher(complexBat), null);

    // 4. Tier 2 with real agentapi.bat invokes language_server.exe DIRECTLY (no cmd.exe) with multi-line >9000-char prompt & metacharacters
    const longPrompt = '# [auto-handoff] 多行交接单 🚀\nLine 2 & | < > ^ %PATH% !VAR! "quoted"\n' + '中'.repeat(9200);
    const directCalls = [];
    const rDirect = await dispatchNewConversation({
      server: null,
      title: '[续接] Multi-line Test',
      promptText: longPrompt,
      copyToClipboard: false,
      desktopNotify: false,
      agentapiPath: realBat,
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        directCalls.push({ cmd, args, opts });
        return { stdout: 'Created 22222222-3333-4444-5555-666666666666\r\n', stderr: '' };
      },
    });
    assert.equal(rDirect.ok, true);
    assert.equal(rDirect.tier, 'agentapi');
    assert.equal(rDirect.newConversationId, '22222222-3333-4444-5555-666666666666');
    assert.equal(directCalls.length, 1);
    assert.equal(
      directCalls[0].cmd,
      'C:\\Users\\Alice\\AppData\\Local\\Programs\\antigravity\\resources\\bin\\language_server.exe',
    );
    assert.deepEqual(directCalls[0].args.slice(0, 3), ['agentapi', 'new-conversation', '--title=[续接] Multi-line Test']);
    assert.equal(directCalls[0].args[3], longPrompt);

    // 5. Tier 2 with un-unwrappable .bat rejects multi-line / metacharacter prompt cleanly and falls back to Tier 3 without invoking cmd.exe
    const fallbackCalls = [];
    const rGuarded = await dispatchNewConversation({
      server: null,
      model: 'gemini-4-hydrogen-high',
      title: 'Guarded',
      promptText: 'Line 1\nLine 2 & calc.exe',
      copyToClipboard: true,
      desktopNotify: true,
      agentapiPath: complexBat,
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        fallbackCalls.push({ cmd, args, opts });
        return { stdout: '', stderr: '' };
      },
    });
    assert.equal(rGuarded.ok, true);
    assert.equal(rGuarded.tier, 'clipboard');
    assert.equal(fallbackCalls.some((c) => c.cmd === 'cmd.exe'), false);
    assert.ok(rGuarded.error.includes('cmd.exe'));

    // 6. Tier 2 with un-unwrappable .bat and safe single-line prompt uses cmd.exe /d /s /c call
    const safeBatCalls = [];
    const rSafeBat = await dispatchNewConversation({
      server: null,
      title: 'Safe Single Line',
      promptText: 'Continue on Windows',
      copyToClipboard: false,
      desktopNotify: false,
      agentapiPath: emptyBat,
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        safeBatCalls.push({ cmd, args, opts });
        return { stdout: '33333333-4444-5555-6666-777777777777', stderr: '' };
      },
    });
    assert.equal(rSafeBat.ok, true);
    assert.equal(rSafeBat.tier, 'agentapi');
    assert.equal(safeBatCalls[0].cmd, 'cmd.exe');
    assert.deepEqual(safeBatCalls[0].args.slice(0, 6), ['/d', '/s', '/c', 'call', emptyBat, 'new-conversation']);

    // 7. copyTextToClipboard uses StreamReader + OpenStandardInput (never mutates [Console]::InputEncoding)
    const clipCalls = [];
    const clipRes = await copyTextToClipboard(
      '中文剪贴板 🚀',
      async (cmd, args, opts) => {
        clipCalls.push({ cmd, args, opts });
        return { stdout: '', stderr: '' };
      },
      { platform: 'win32' },
    );
    assert.equal(clipRes.ok, true);
    assert.equal(clipCalls[0].cmd, 'powershell.exe');
    const clipPsCmd = clipCalls[0].args[clipCalls[0].args.length - 1];
    assert.ok(clipPsCmd.includes('StreamReader') && clipPsCmd.includes('OpenStandardInput'));
    assert.ok(clipPsCmd.includes('UTF8') && clipPsCmd.includes('Set-Clipboard'));
    assert.equal(clipPsCmd.includes('InputEncoding'), false);

    // 8. sendDesktopNotification uses registered Windows PowerShell AUMID and returns false on error
    const toastCalls = [];
    const okNotify = await sendDesktopNotification(
      '标题',
      '内容 <xml>&test',
      async (cmd, args, opts) => {
        toastCalls.push({ cmd, args, opts });
        return { stdout: '', stderr: '' };
      },
      { platform: 'win32' },
    );
    assert.equal(okNotify, true);
    assert.equal(toastCalls[0].cmd, 'powershell.exe');
    const toastPsCmd = toastCalls[0].args[toastCalls[0].args.length - 1];
    assert.ok(toastPsCmd.includes('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'));
    assert.ok(toastPsCmd.includes('Windows.Data.Xml.Dom.XmlDocument'));
    assert.equal(toastCalls[0].opts.env.AGY_NOTIFY_TITLE, '标题');
    assert.equal(toastCalls[0].opts.env.AGY_NOTIFY_BODY, '内容 <xml>&test');

    const failNotify = await sendDesktopNotification(
      '标题',
      '内容',
      async () => {
        throw new Error('toast disabled');
      },
      { platform: 'win32' },
    );
    assert.equal(failNotify, false);

    // 9. discoverLanguageServers handles UTF-8 BOM hub_*.json
    const daemonDir = path.join(tmpDir, 'daemon');
    fs.mkdirSync(daemonDir, { recursive: true });
    fs.writeFileSync(
      path.join(daemonDir, 'hub_20001.json'),
      `\uFEFF${JSON.stringify({ pid: process.pid, httpPort: 20001, lsVersion: '2.35.2', csrfToken: 'bom-tok' })}\r\n`,
      'utf8',
    );
    const bomServers = discoverLanguageServers(tmpDir);
    assert.equal(bomServers.length, 1);
    assert.equal(bomServers[0].csrfToken, 'bom-tok');

    // 10. cleanChildEnv strips ELECTRON_RUN_AS_NODE case-insensitively on win32
    const cleaned = cleanChildEnv({ Path: 'C:\\Windows', Electron_Run_As_Node: '1' }, { platform: 'win32' });
    assert.equal('Electron_Run_As_Node' in cleaned, false);

    // 11. Real Windows cmd.exe /d /s /c call execution with space + Chinese path (when running on win32)
    if (process.platform === 'win32') {
      const spaceDir = path.join(tmpDir, 'dir with space 中文');
      fs.mkdirSync(spaceDir, { recursive: true });
      const liveBat = path.join(spaceDir, 'agentapi.bat');
      fs.writeFileSync(
        liveBat,
        '@echo off\r\necho Created 44444444-5555-6666-7777-888888888888\r\n',
        'utf8',
      );
      const rLive = await dispatchNewConversation({
        server: null,
        title: 'Live Space Path',
        promptText: 'Continue on Windows',
        copyToClipboard: false,
        desktopNotify: false,
        agentapiPath: liveBat,
        platform: 'win32',
      });
      assert.equal(rLive.ok, true);
      assert.equal(rLive.tier, 'agentapi');
      assert.equal(rLive.newConversationId, '44444444-5555-6666-7777-888888888888');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
