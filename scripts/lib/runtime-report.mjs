// A skipped case is excluded from passes. Missing files and failed assertions are failures.
export function createRuntimeReport(host, metadata = {}) {
  const cases = [];
  return {
    async test(name, dependencies, run) {
      const files = dependencies.map((dep) => host.files.find((file) => file.name === dep));
      const unreadable = files.some((file) => !file || file.status === "unreadable");
      const modified = files.filter((file) => file?.status === "modified");
      if (!unreadable && modified.length) {
        const reason = modified.map((file) => file.name + " " + file.markers.join(", ")).join("; ");
        cases.push({ name, status: "skipped", reason, dependencies });
        console.log(`  SKIP ${name}: ${reason}`);
        return;
      }
      try {
        if (unreadable || files.some((file) => !file)) throw new Error("验证依赖文件不可读：" + dependencies.join(", "));
        await run();
        cases.push({ name, status: "passed", dependencies });
      } catch (error) {
        cases.push({ name, status: "failed", reason: String(error?.message ?? error), dependencies });
        throw error;
      }
    },
    summary(completed, assertions) {
      const passed = cases.filter((c) => c.status === "passed").length;
      const skipped = cases.filter((c) => c.status === "skipped").length;
      const failed = cases.filter((c) => c.status === "failed").length + (!completed && !cases.some((c) => c.status === "failed") ? 1 : 0);
      return { ...metadata, completed, passed, skipped, failed, assertions, cases, host,
        fullyVerified: completed && failed === 0 && skipped === 0 && host.modified.length === 0 && !host.files.some((file) => file.status === "unreadable") };
    },
  };
}
