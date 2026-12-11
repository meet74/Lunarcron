# Contributing

Bug reports and pull requests are welcome.

## Setup

You need Node.js 18 or newer and git. There are no runtime dependencies, and please keep it that way.

```
git clone https://github.com/meet74/lunarcron
cd lunarcron
npm test
```

## Ground rules

- Tests use `node:test`. Add or update a test with every change in behaviour.
- Keep it working on Windows, macOS and Linux. Use `path.join`, not hardcoded slashes.
- Keep the compliance design intact: only the user's own `claude` binary, one task at a time, no retrying around a usage limit, no touching credential files, and runs that stop when the queue is empty. Changes that weaken these will not be merged.
- Comments only where the code is not obvious.
- Small pull requests are easier to review than big ones.

## Reporting a bug

Open an issue with your OS, Node version, the output of `lunarcron doctor`, and what you expected to happen.
