#!/usr/bin/env node
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('0.0.0-fake');
  process.exit(0);
}

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

if (process.env.FAKE_CLAUDE_LOG) {
  appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, input, cwd: process.cwd() }) + '\n');
}

const mode = process.env.FAKE_CLAUDE_MODE || 'success';
const result = (extra) =>
  console.log(
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      duration_ms: 5,
      num_turns: 2,
      session_id: 'fake-session',
      total_cost_usd: 0.01,
      ...extra,
    }),
  );

function succeed() {
  writeFileSync(path.join(process.cwd(), 'lunarcron-output.txt'), input.split('\n')[0] + '\n');
  result({ result: 'Wrote lunarcron-output.txt. Assumed nothing else was needed.' });
}

if (mode === 'hang') {
  setTimeout(() => {}, 60000);
} else if (mode === 'error') {
  result({ subtype: 'error_during_execution', is_error: true, result: 'Something broke' });
  process.exit(1);
} else if (mode === 'limit-epoch') {
  const marker = process.env.FAKE_CLAUDE_STATE;
  if (marker && !existsSync(marker)) {
    writeFileSync(marker, '1');
    const reset = Math.floor(Date.now() / 1000) + 2;
    result({ is_error: true, result: `Claude AI usage limit reached|${reset}` });
    process.exit(1);
  }
  succeed();
} else {
  succeed();
}
