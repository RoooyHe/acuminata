export function launchLinks(argv: string[]) {
  return argv.flatMap((arg) => {
    if (!/^https?:\/\//i.test(arg)) return [];
    try {
      const url = new URL(arg);
      return url.username || url.password ? [] : [url.href];
    } catch {
      return [];
    }
  });
}
