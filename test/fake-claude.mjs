#!/usr/bin/env node
// A stand-in for Claude Code in tests. It records its arguments and stdin, then acts
// according to FAKE_CLAUDE_MODE.
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CLAUDE_MODE ?? '';

if (args[0] === '--version') {
  console.log('2.1.353 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth') {
  const signedIn = mode !== 'signed-out';
  console.log(JSON.stringify({ loggedIn: signedIn, authMethod: signedIn ? 'claude.ai' : 'none' }));
  process.exit(signedIn ? 0 : 1);
}

let stdin = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) stdin += chunk;
writeFileSync(`${process.env.FAKE_CLAUDE_RECORD}.args`, JSON.stringify(args));
writeFileSync(`${process.env.FAKE_CLAUDE_RECORD}.stdin`, stdin);

const fixture = () => readFileSync(process.env.FAKE_CLAUDE_FIXTURE, 'utf8');

switch (mode) {
  case 'hang':
    process.on('SIGINT', () => process.exit(130));
    process.stdout.write(fixture().split('\n')[0] + '\n');
    setInterval(() => undefined, 1000);
    break;
  case 'stubborn':
    // ignores SIGINT, so only SIGTERM stops it
    process.on('SIGINT', () => undefined);
    process.stdout.write(fixture().split('\n')[0] + '\n');
    setInterval(() => undefined, 1000);
    break;
  case 'no-session':
    console.error('No conversation found with session ID: 0000');
    process.exit(1);
    break;
  case 'crash':
    console.error('boom');
    process.exit(2);
    break;
  default:
    process.stdout.write(fixture());
}
