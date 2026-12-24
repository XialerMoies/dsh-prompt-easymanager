// Keep persistence failures separate from runtime refresh and validation failures.
export class StatePersistenceError extends Error {
  constructor(error) {
    super("配置未保存：" + String(error?.message ?? error));
    this.name = "StatePersistenceError";
    this.status = 500;
    this.outcome = "state-write-failed";
  }
}

export function checkedWrite(write, patch, options) {
  try {
    const result = write(patch, { ...options, strict: true });
    if (result?.ok === false) throw new Error(result.error || "写入失败");
    return result;
  } catch (error) {
    if (error instanceof StatePersistenceError) throw error;
    throw new StatePersistenceError(error);
  }
}

export function withStatePersistence(handler) {
  return async (request, url, deps) => {
    let warning = null;
    try {
      return await handler(request, url, { ...deps,
        writeState: (patch, options) => checkedWrite(deps.writeState, patch, options),
        syncInjector: (...args) => {
          try { return deps.syncInjector?.(...args); }
          catch (error) { warning = `操作已完成；运行状态刷新失败，请重新读取或重启 DSH：${error?.message ?? error}`; }
        },
        jsonOf: (data, status = 200) => deps.jsonOf(warning && status < 400
          ? { ...data, warning, runtimeRefreshFailed: true } : data, status),
      });
    } catch (error) {
      if (!(error instanceof StatePersistenceError)) throw error;
      return deps.jsonOf({ ok: false, outcome: error.outcome, error: error.message }, 500);
    }
  };
}
