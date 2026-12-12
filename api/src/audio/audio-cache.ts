export class AudioCache<T> {
  private readonly entries = new Map<
    string,
    { value: T; size: number; expires: number }
  >();
  private bytes = 0;
  private expiryTimer?: NodeJS.Timeout;

  constructor(
    private readonly maxBytes: number,
    private readonly ttlMs: number,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (entry.expires <= Date.now()) {
      this.bytes -= entry.size;
      return;
    }
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, size: number) {
    if (size > this.maxBytes) return false;
    const previous = this.entries.get(key);
    if (previous) {
      this.entries.delete(key);
      this.bytes -= previous.size;
    }
    while (this.entries.size) {
      const oldest = this.entries.entries().next();
      if (oldest.done) break;
      const [key, entry] = oldest.value;
      if (this.bytes + size <= this.maxBytes && entry.expires > Date.now())
        break;
      this.entries.delete(key);
      this.bytes -= entry.size;
    }
    this.entries.set(key, { value, size, expires: Date.now() + this.ttlMs });
    this.bytes += size;
    this.scheduleExpiry();
    return true;
  }

  close() {
    clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
    this.entries.clear();
    this.bytes = 0;
  }

  private scheduleExpiry() {
    if (this.expiryTimer) return;
    let next = Infinity;
    for (const { expires } of this.entries.values())
      next = Math.min(next, expires);
    if (!Number.isFinite(next)) return;
    this.expiryTimer = setTimeout(
      () => {
        this.expiryTimer = undefined;
        const now = Date.now();
        for (const [key, entry] of this.entries) {
          if (entry.expires > now) continue;
          this.entries.delete(key);
          this.bytes -= entry.size;
        }
        this.scheduleExpiry();
      },
      Math.min(2_147_483_647, Math.max(0, next - Date.now())),
    );
    this.expiryTimer.unref();
  }
}
