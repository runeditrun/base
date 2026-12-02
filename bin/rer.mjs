#!/usr/bin/env -S node --
import { main } from '../cli/main.mjs';
process.exitCode = await main();
