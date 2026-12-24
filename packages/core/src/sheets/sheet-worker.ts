import { parentPort } from 'node:worker_threads';
import wasm from '@ironcalc/wasm/wasm_bg.wasm';
import { answerCall, BookHost, type HostCall } from './book-host.js';
import { IronCalc } from './calc.js';

/**
 * The open books in a thread of their own, so that a large sheet never holds up the app or its
 * Stop button. Built to a file of its own (`sheet-worker.cjs`) with the calculator inside it.
 */
const host = new BookHost(() => new IronCalc(wasm));
parentPort?.on('message', (call: HostCall) => parentPort?.postMessage(answerCall(host, call)));
