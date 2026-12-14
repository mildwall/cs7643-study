// Runs exercises with Pyodide in a worker. Kept outside the bundle because it imports from a CDN.
const VERSION = 'v314.0.7';
const hostPostMessage = globalThis.postMessage.bind(globalThis);
const hostAddEventListener = globalThis.addEventListener.bind(globalThis);
const NativeUint8Array = Uint8Array;
const NativeFloat64Array = Float64Array;
const NativeError = Error;
const NativeString = String;
const fnBind = Function.prototype.call.bind(Function.prototype.bind);
const nativeIsView = ArrayBuffer.isView;
const nativeIsInteger = Number.isInteger;
const nativeAbByteLen = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get,
);
const nativeAbSlice = fnBind(Function.prototype.call, ArrayBuffer.prototype.slice);
const nativeTaProto = Object.getPrototypeOf(Uint8Array.prototype);
const nativeTaByteLen = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(nativeTaProto, 'byteLength').get,
);
const nativeTaByteOffset = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(nativeTaProto, 'byteOffset').get,
);
const nativeTaBuffer = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(nativeTaProto, 'buffer').get,
);
const nativeDvByteLen = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(DataView.prototype, 'byteLength').get,
);
const nativeDvByteOffset = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(DataView.prototype, 'byteOffset').get,
);
const nativeDvBuffer = fnBind(
  Function.prototype.call,
  Object.getOwnPropertyDescriptor(DataView.prototype, 'buffer').get,
);
const nativeU8Set = fnBind(Function.prototype.call, Uint8Array.prototype.set);

function isNativeArrayBuffer(v) {
  if (!v || typeof v !== 'object') return false;
  try {
    nativeAbByteLen(v);
    return true;
  } catch {
    return false;
  }
}

function getViewSliceInfo(v) {
  try {
    return {
      buffer: nativeTaBuffer(v),
      byteOffset: nativeTaByteOffset(v),
      byteLength: nativeTaByteLen(v),
    };
  } catch {
    return {
      buffer: nativeDvBuffer(v),
      byteOffset: nativeDvByteOffset(v),
      byteLength: nativeDvByteLen(v),
    };
  }
}

const NativeMessageEvent = typeof MessageEvent !== 'undefined' ? MessageEvent : null;
const nativeMsgDataDesc = NativeMessageEvent
  ? Object.getOwnPropertyDescriptor(NativeMessageEvent.prototype, 'data')
  : null;
const nativeMsgPortsDesc = NativeMessageEvent
  ? Object.getOwnPropertyDescriptor(NativeMessageEvent.prototype, 'ports')
  : null;
const nativeMsgDataGet =
  typeof nativeMsgDataDesc?.get === 'function' ? fnBind(Function.prototype.call, nativeMsgDataDesc.get) : null;
const nativeMsgPortsGet =
  typeof nativeMsgPortsDesc?.get === 'function' ? fnBind(Function.prototype.call, nativeMsgPortsDesc.get) : null;
const nativePortProto = typeof MessagePort !== 'undefined' ? MessagePort.prototype : null;
const nativePortAddListener =
  typeof nativePortProto?.addEventListener === 'function'
    ? nativePortProto.addEventListener
    : typeof EventTarget !== 'undefined' && typeof EventTarget.prototype?.addEventListener === 'function'
      ? EventTarget.prototype.addEventListener
      : null;
const nativePortRemoveListener =
  typeof nativePortProto?.removeEventListener === 'function'
    ? nativePortProto.removeEventListener
    : typeof EventTarget !== 'undefined' && typeof EventTarget.prototype?.removeEventListener === 'function'
      ? EventTarget.prototype.removeEventListener
      : null;
const nativePortStart = typeof nativePortProto?.start === 'function' ? nativePortProto.start : null;
const nativePortClose = typeof nativePortProto?.close === 'function' ? nativePortProto.close : null;
const nativePortPostMessage = typeof nativePortProto?.postMessage === 'function' ? nativePortProto.postMessage : null;
const NativeMessagePort = typeof MessagePort !== 'undefined' ? MessagePort : null;

function bindPortOps(port) {
  const isNative = NativeMessagePort !== null && port instanceof NativeMessagePort;
  const boundPost =
    isNative && nativePortPostMessage ? fnBind(nativePortPostMessage, port) : fnBind(port.postMessage, port);
  const boundStart =
    isNative && nativePortStart
      ? fnBind(nativePortStart, port)
      : typeof port.start === 'function'
        ? fnBind(port.start, port)
        : () => {};
  const boundClose =
    isNative && nativePortClose
      ? fnBind(nativePortClose, port)
      : typeof port.close === 'function'
        ? fnBind(port.close, port)
        : () => {};
  const boundAdd =
    isNative && nativePortAddListener
      ? fnBind(nativePortAddListener, port)
      : typeof port.addEventListener === 'function'
        ? fnBind(port.addEventListener, port)
        : null;
  const boundRem =
    isNative && nativePortRemoveListener
      ? fnBind(nativePortRemoveListener, port)
      : typeof port.removeEventListener === 'function'
        ? fnBind(port.removeEventListener, port)
        : null;
  const readData = isNative && nativeMsgDataGet !== null ? nativeMsgDataGet : (ev) => ev?.data;
  const readPorts = isNative && nativeMsgPortsGet !== null ? nativeMsgPortsGet : (ev) => ev?.ports;
  return {
    post: (msg, transfer) => (transfer !== undefined ? boundPost(msg, transfer) : boundPost(msg)),
    start: () => boundStart(),
    close: () => boundClose(),
    readData,
    readPorts,
    addMessageListener: boundAdd
      ? (fn) => boundAdd('message', fn)
      : (fn) => {
          port.onmessage = fn;
        },
    removeMessageListener: boundRem
      ? (fn) => boundRem('message', fn)
      : () => {
          port.onmessage = null;
        },
  };
}

let controlPort = null;
let controlPost = null;
let readySent = false;
let bootState = 'loading';
let bootError = null;
let lastStatus = null;
let activeJobId = undefined;

const emit = (msg) => {
  if (msg && msg.type === 'status' && activeJobId === undefined) {
    lastStatus = String(msg.text ?? '');
  }
  const payload = activeJobId !== undefined ? { ...msg, jobId: activeJobId } : msg;
  if (controlPost !== null) controlPost(payload);
  else hostPostMessage(payload);
};

const loading = (async () => {
  emit({ type: 'status', text: 'Downloading Python (first run only)' });
  const { loadPyodide } = await import(`https://cdn.jsdelivr.net/pyodide/${VERSION}/full/pyodide.mjs`);
  const py = await loadPyodide({
    stdout: (text) => emit({ type: 'stdout', text }),
    stderr: (text) => emit({ type: 'stderr', text }),
  });
  emit({ type: 'status', text: 'Loading NumPy' });
  await py.loadPackage('numpy', { messageCallback: () => {} });
  return py;
})();

loading.then(
  () => {
    bootState = 'ready';
    if (controlPost !== null) {
      if (!readySent) {
        readySent = true;
        controlPost({ type: 'ready' });
      }
    } else {
      hostPostMessage({ type: 'ready' });
    }
  },
  (e) => {
    bootState = 'failed';
    bootError = `Python could not be loaded: ${e}`;
    if (controlPost !== null) {
      if (!readySent) {
        readySent = true;
        controlPost({ type: 'done', ok: false, error: bootError });
      }
    } else {
      hostPostMessage({ type: 'done', ok: false, error: bootError });
    }
  },
);

const STUDIO_JOB_FILES = Object.freeze({
  'trusted_ladder_probe.py': new Set(),
  'trusted_ladder_verify.py': new Set(),
  'trusted_review_verify.py': new Set(),
  'trusted_train_sgd.py': new Set(),
  'mutant_probe.py': new Set(),
  'decide_math.py': new Set(),
  'scratch_validate.py': new Set(),
  'learner_ladder_eval.py': new Set(),
  'learner_review_eval.py': new Set(),
  'learner_train_rpc.py': new Set(),
  'ladder_check.py': new Set(),
  'exercise.py': new Set(['ladder/checks.py']),
});

const RPC_ROLE_FILES = Object.freeze({
  server: 'learner_train_rpc.py',
  client: 'trusted_train_sgd.py',
});

function isPlainLabFile(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    !name.includes('..') &&
    !name.includes('/') &&
    !name.includes('\\')
  );
}

function cleanPyError(e, file) {
  const text = NativeString(e?.message ?? e);
  const mine = text.lastIndexOf(`File "/home/pyodide/${file}"`);
  return mine > 0 ? `Traceback:\n  ${text.slice(mine)}` : text;
}

function toOwnedUint8Array(val, destroyProxy = false, expectedByteLength = null) {
  const checkLen = (len) => {
    if (expectedByteLength !== null && len !== expectedByteLength) {
      throw new NativeError(`Gradient buffer byte length mismatch: got ${len}, expected ${expectedByteLength}.`);
    }
  };
  if (isNativeArrayBuffer(val)) {
    checkLen(nativeAbByteLen(val));
    return new NativeUint8Array(nativeAbSlice(val, 0));
  }
  if (nativeIsView(val)) {
    const info = getViewSliceInfo(val);
    checkLen(info.byteLength);
    const u8 = new NativeUint8Array(info.byteLength);
    nativeU8Set(u8, new NativeUint8Array(info.buffer, info.byteOffset, info.byteLength));
    return u8;
  }
  if (val && typeof val.toJs === 'function') {
    try {
      const jsVal = val.toJs({ create_pyproxies: false });
      if (nativeIsView(jsVal)) {
        const info = getViewSliceInfo(jsVal);
        checkLen(info.byteLength);
        const u8 = new NativeUint8Array(info.byteLength);
        nativeU8Set(u8, new NativeUint8Array(info.buffer, info.byteOffset, info.byteLength));
        return u8;
      }
      if (isNativeArrayBuffer(jsVal)) {
        checkLen(nativeAbByteLen(jsVal));
        return new NativeUint8Array(nativeAbSlice(jsVal, 0));
      }
    } finally {
      if (destroyProxy && typeof val.destroy === 'function') val.destroy();
    }
  }
  throw new NativeError('Expected byte buffer payload.');
}

async function runStandardScript(py, file) {
  return py.runPythonAsync(`
import json as _studio_json, runpy as _studio_runpy, sys as _studio_sys
_studio_dumps = _studio_json.dumps
_studio_stdout, _studio_stderr = _studio_sys.stdout, _studio_sys.stderr
_studio_sys.argv = [${JSON.stringify(file)}]
_studio_out = None
_g = None
try:
    _g = _studio_runpy.run_path(${JSON.stringify(`/home/pyodide/${file}`)}, run_name="__main__")
    if isinstance(_g, dict) and "_STUDIO_RESULT" in _g:
        _studio_out = _studio_dumps(_g["_STUDIO_RESULT"], allow_nan=False)
finally:
    _g = None
    _studio_stdout.flush()
    _studio_stderr.flush()
_studio_out
`);
}

async function runRpcServer(py, file, rpcPort, replyDone) {
  const rpcOps = bindPortOps(rpcPort);
  let stepFn = null;
  try {
    stepFn = await py.runPythonAsync(`
import runpy as _studio_runpy, sys as _studio_sys
_studio_stdout, _studio_stderr = _studio_sys.stdout, _studio_sys.stderr
_studio_sys.argv = [${JSON.stringify(file)}]
_studio_step = None
try:
    _g = _studio_runpy.run_path(${JSON.stringify(`/home/pyodide/${file}`)}, run_name="__main__")
    _err = _g.get("_STUDIO_RPC_INIT_ERROR") if isinstance(_g, dict) else None
    if isinstance(_err, str) and _err:
        raise RuntimeError(_err)
    _studio_step = _g.get("_STUDIO_RPC_STEP") if isinstance(_g, dict) else None
    if not callable(_studio_step):
        raise RuntimeError("Learner RPC server did not expose _STUDIO_RPC_STEP.")
finally:
    _studio_stdout.flush()
    _studio_stderr.flush()
_studio_step
`);
  } catch (e) {
    const errMsg = cleanPyError(e, file);
    try {
      rpcOps.post({ type: 'rpc-abort', error: errMsg });
    } catch {
      // ignore if peer already closed
    }
    rpcOps.close();
    replyDone({ type: 'done', ok: false, error: errMsg });
    return;
  }

  await new Promise((resolve) => {
    let closed = false;
    const onRpcMessage = (ev) => {
      if (closed) return;
      const msg = rpcOps.readData(ev);
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'rpc-close') {
        finish(null);
        return;
      }
      if (msg.type !== 'grad') return;
      try {
        const H = msg.H;
        const m = msg.m;
        const C = msg.C;
        const N = msg.N;
        if (
          !nativeIsInteger(H) || H <= 0 ||
          !nativeIsInteger(m) || m <= 0 ||
          !nativeIsInteger(C) || C <= 0 ||
          !nativeIsInteger(N) || N <= 0
        ) {
          rpcOps.post({ type: 'grad-res', reqId: msg.reqId, ok: false, error: 'Invalid RPC tensor dimensions.' });
          return;
        }
        const expectedBytes = (H * m + H + C * H + C) * 8;
        const pU8 = toOwnedUint8Array(msg.paramsBuf, false, expectedBytes);
        const xU8 = toOwnedUint8Array(msg.xBuf, false, N * m * 8);
        const yU8 = toOwnedUint8Array(msg.yBuf, false, N * 8);
        const out = stepFn(pU8, xU8, yU8, H, m, C, N, msg.reg);
        if (typeof out === 'string') {
          rpcOps.post({ type: 'grad-res', reqId: msg.reqId, ok: false, error: out });
          return;
        }
        if (
          !isNativeArrayBuffer(out) &&
          !nativeIsView(out) &&
          !(out && typeof out.toJs === 'function')
        ) {
          rpcOps.post({ type: 'grad-res', reqId: msg.reqId, ok: false, error: 'Learner RPC step returned an invalid payload type.' });
          return;
        }
        const gradsU8 = toOwnedUint8Array(out, true, expectedBytes);
        const gradsInfo = getViewSliceInfo(gradsU8);
        const gradsF64 = new NativeFloat64Array(gradsInfo.buffer, gradsInfo.byteOffset, gradsInfo.byteLength / 8);
        rpcOps.post({ type: 'grad-res', reqId: msg.reqId, ok: true, gradsBuf: gradsF64 }, [gradsInfo.buffer]);
      } catch (e) {
        rpcOps.post({ type: 'grad-res', reqId: msg.reqId, ok: false, error: cleanPyError(e, file) });
      }
    };
    const finish = (err) => {
      if (closed) return;
      closed = true;
      rpcOps.removeMessageListener(onRpcMessage);
      rpcOps.close();
      if (stepFn && typeof stepFn.destroy === 'function') stepFn.destroy();
      stepFn = null;
      if (err) replyDone({ type: 'done', ok: false, error: err });
      else replyDone({ type: 'done', ok: true });
      resolve();
    };

    rpcOps.addMessageListener(onRpcMessage);
    rpcOps.start();
  });
}

async function runRpcClient(py, file, rpcPort) {
  const rpcOps = bindPortOps(rpcPort);
  let nextReqId = 1;
  let closed = false;
  let abortedError = null;
  let pending = null;

  const onRpcMessage = (ev) => {
    const msg = rpcOps.readData(ev);
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'rpc-abort') {
      abortedError = NativeString(msg.error || 'Learner worker failed.');
      if (pending) {
        const p = pending;
        pending = null;
        p.reject(new NativeError(abortedError));
      }
      return;
    }
    if (msg.type === 'grad-res' && pending && msg.reqId === pending.reqId) {
      const p = pending;
      pending = null;
      if (msg.ok && (isNativeArrayBuffer(msg.gradsBuf) || nativeIsView(msg.gradsBuf))) {
        try {
          p.resolve(toOwnedUint8Array(msg.gradsBuf, false, p.expectedBytes));
        } catch (e) {
          p.reject(e);
        }
      } else {
        p.reject(new NativeError(NativeString(msg.error || 'Learner gradient step failed.')));
      }
    }
  };

  const closeRpc = () => {
    if (closed) return;
    closed = true;
    if (pending) {
      const p = pending;
      pending = null;
      p.reject(new NativeError(abortedError || 'RPC channel closed.'));
    }
    try {
      rpcOps.post({ type: 'rpc-close' });
    } catch {
      // ignore if peer already closed
    }
    rpcOps.removeMessageListener(onRpcMessage);
    rpcOps.close();
  };

  rpcOps.addMessageListener(onRpcMessage);
  rpcOps.start();

  const rpcGrad = (paramsRaw, xRaw, yRaw, H, m, C, N, reg) => {
    if (closed) return Promise.reject(new NativeError(abortedError || 'RPC channel is closed.'));
    if (abortedError) return Promise.reject(new NativeError(abortedError));
    if (pending) return Promise.reject(new NativeError('Concurrent RPC gradient requests are not supported.'));
    if (
      !Number.isInteger(H) || H <= 0 ||
      !Number.isInteger(m) || m <= 0 ||
      !Number.isInteger(C) || C <= 0 ||
      !Number.isInteger(N) || N <= 0
    ) {
      return Promise.reject(new NativeError('Invalid RPC tensor dimensions.'));
    }
    const expectedBytes = (H * m + H + C * H + C) * 8;
    const pBuf = toOwnedUint8Array(paramsRaw, false, expectedBytes).buffer;
    const xBuf = toOwnedUint8Array(xRaw, false, N * m * 8).buffer;
    const yBuf = toOwnedUint8Array(yRaw, false, N * 8).buffer;
    const reqId = nextReqId++;
    return new Promise((resolve, reject) => {
      pending = { reqId, expectedBytes, resolve, reject };
      try {
        rpcOps.post({ type: 'grad', reqId, paramsBuf: pBuf, xBuf, yBuf, H, m, C, N, reg }, [pBuf, xBuf, yBuf]);
      } catch (e) {
        pending = null;
        reject(e);
      }
    });
  };

  py.globals.set('_studio_rpc_grad', rpcGrad);
  py.globals.set('_studio_rpc_close', closeRpc);
  try {
    return await py.runPythonAsync(`
import inspect as _studio_inspect, json as _studio_json, runpy as _studio_runpy, sys as _studio_sys
_studio_dumps = _studio_json.dumps
_studio_stdout, _studio_stderr = _studio_sys.stdout, _studio_sys.stderr
_studio_sys.argv = [${JSON.stringify(file)}]
_studio_out = None
_g = None
try:
    _g = _studio_runpy.run_path(
        ${JSON.stringify(`/home/pyodide/${file}`)},
        init_globals={"_STUDIO_RPC_GRAD": _studio_rpc_grad, "_STUDIO_RPC_CLOSE": _studio_rpc_close},
        run_name="__main__",
    )
    if isinstance(_g, dict) and callable(_g.get("_studio_main")):
        _coro = _g["_studio_main"]()
        _res = await _coro if _studio_inspect.isawaitable(_coro) else _coro
        if _res is not None:
            _g["_STUDIO_RESULT"] = _res
    if isinstance(_g, dict) and "_STUDIO_RESULT" in _g:
        _studio_out = _studio_dumps(_g["_STUDIO_RESULT"], allow_nan=False)
finally:
    _g = None
    _studio_stdout.flush()
    _studio_stderr.flush()
_studio_out
`);
  } finally {
    closeRpc();
    py.globals.delete('_studio_rpc_grad');
    py.globals.delete('_studio_rpc_close');
  }
}

async function handleStudioMessage(data, ports) {
  if (!data || data.type !== 'run' || controlPost === null) return;
  const jobId = typeof data.jobId === 'string' && data.jobId.length > 0 ? data.jobId : undefined;
  const jobToken = typeof data.jobToken === 'string' && data.jobToken.length > 0 ? data.jobToken : undefined;
  const replyDone = (msg) =>
    controlPost({
      ...msg,
      ...(jobId !== undefined ? { jobId } : {}),
      ...(jobToken !== undefined ? { jobToken } : {}),
    });

  if (jobId === undefined || jobToken === undefined) {
    replyDone({ type: 'done', ok: false, error: 'Refused missing job credentials.' });
    return;
  }
  if (typeof data.file !== 'string' || !Object.hasOwn(STUDIO_JOB_FILES, data.file)) {
    replyDone({ type: 'done', ok: false, error: 'Refused disallowed Studio script filename.' });
    return;
  }
  const allowedAux = STUDIO_JOB_FILES[data.file];

  let files = null;
  if (data.files !== undefined) {
    if (!data.files || typeof data.files !== 'object' || Array.isArray(data.files)) {
      replyDone({ type: 'done', ok: false, error: 'Refused invalid auxiliary files payload.' });
      return;
    }
    if (allowedAux.size === 0) {
      replyDone({ type: 'done', ok: false, error: `Refused auxiliary files for ${data.file}.` });
      return;
    }
    for (const [relPath, content] of Object.entries(data.files)) {
      if (!allowedAux.has(relPath) || typeof content !== 'string') {
        replyDone({ type: 'done', ok: false, error: `Refused disallowed auxiliary file path: ${String(relPath)}` });
        return;
      }
    }
    files = data.files;
  }

  const rpcRole = data.rpcRole;
  const rpcPort = ports && ports[0] ? ports[0] : null;
  if (rpcRole !== undefined) {
    if (
      (rpcRole !== 'server' && rpcRole !== 'client') ||
      RPC_ROLE_FILES[rpcRole] !== data.file ||
      !rpcPort
    ) {
      if (rpcPort) rpcPort.close();
      replyDone({ type: 'done', ok: false, error: 'Refused invalid RPC role or missing port.' });
      return;
    }
  } else if (data.file === RPC_ROLE_FILES.server || data.file === RPC_ROLE_FILES.client) {
    replyDone({ type: 'done', ok: false, error: 'Refused RPC script without required RPC role.' });
    return;
  }

  let rpcHandedOff = false;
  try {
    const py = await loading;
    activeJobId = jobId;
    if (files) {
      for (const [relPath, content] of Object.entries(files)) {
        const slash = relPath.lastIndexOf('/');
        if (slash > 0) py.FS.mkdirTree(`/home/pyodide/${relPath.slice(0, slash)}`);
        py.FS.writeFile(`/home/pyodide/${relPath}`, content);
      }
    }
    py.FS.writeFile(`/home/pyodide/${data.file}`, NativeString(data.code ?? ''));
    if (rpcRole === 'server') {
      rpcHandedOff = true;
      await runRpcServer(py, data.file, rpcPort, replyDone);
      return;
    }
    if (rpcRole === 'client') rpcHandedOff = true;
    const rawResult =
      rpcRole === 'client' ? await runRpcClient(py, data.file, rpcPort) : await runStandardScript(py, data.file);
    replyDone({ type: 'done', ok: true, ...(typeof rawResult === 'string' ? { result: rawResult } : {}) });
  } catch (e) {
    const errMsg = cleanPyError(e, data.file);
    if (rpcPort && !rpcHandedOff) {
      try {
        if (rpcRole === 'server') rpcPort.postMessage({ type: 'rpc-abort', error: errMsg });
      } catch {
        // ignore if peer already closed
      }
      rpcPort.close();
    }
    replyDone({ type: 'done', ok: false, error: errMsg });
  } finally {
    activeJobId = undefined;
  }
}

async function handleLegacyLabMessage(data) {
  if (!isPlainLabFile(data.file)) {
    hostPostMessage({ type: 'done', ok: false, error: 'Refused unsafe script filename.' });
    return;
  }
  try {
    const py = await loading;
    py.FS.writeFile(`/home/pyodide/${data.file}`, String(data.code ?? ''));
    await runStandardScript(py, data.file);
    hostPostMessage({ type: 'done', ok: true });
  } catch (e) {
    hostPostMessage({ type: 'done', ok: false, error: cleanPyError(e, data.file) });
  }
}

hostAddEventListener('message', (ev) => {
  if (controlPort !== null) return;
  const data = ev?.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'init-port' && ev.ports && ev.ports[0]) {
    controlPort = ev.ports[0];
    const controlOps = bindPortOps(controlPort);
    controlPost = controlOps.post;
    controlOps.addMessageListener((pe) => {
      void handleStudioMessage(controlOps.readData(pe), controlOps.readPorts(pe));
    });
    controlOps.start();
    if (bootState === 'ready' && !readySent) {
      readySent = true;
      controlPost({ type: 'ready' });
    } else if (bootState === 'failed' && !readySent) {
      readySent = true;
      controlPost({ type: 'done', ok: false, error: bootError });
    } else if (lastStatus !== null) {
      controlPost({ type: 'status', text: lastStatus });
    }
    return;
  }
  if (
    data.type === 'run' &&
    data.jobId === undefined &&
    data.files === undefined &&
    data.jobToken === undefined &&
    data.rpcRole === undefined
  ) {
    void handleLegacyLabMessage(data);
  }
});
