# Security policy

Mosaic runs entirely on your own computer and has no server, but it does read files, start programs you open from
a board, and accept commands from the local Claude connector, so security reports are taken seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private reporting instead: go to the repository's
**Security** tab and click **Report a vulnerability**. Include:

- what an attacker could do, and what they need first (a crafted `.mosaicboard` file, a malicious link, local access…);
- steps to reproduce, ideally with a small example file;
- the Mosaic version and your operating system.

You'll get an answer as soon as possible. Once a fix is released, the report can be made public with credit to you,
if you'd like that.

## Supported versions

Only the latest release gets security fixes.

## What's in scope

- Opening a shared `.mosaicboard`, `.mosaicpreset` or `.mosaictheme` file that runs code, reads or writes files
  outside what the user chose, or escapes the window's sandbox.
- The Claude connector acting outside the folders the user ticked, or deleting files.
- Anything that sends data over the network without the user knowing.
- Anything that permanently deletes user files instead of moving them to the Recycle Bin.
