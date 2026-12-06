export type CoordinatorMessage =
  | { type: 'leader_claimed'; tabId: string; orgId: string; timestamp: number }
  | { type: 'leader_released'; tabId: string; orgId: string; timestamp: number }
  | { type: 'poll_snapshot'; tabId: string; orgId: string; payload: unknown };

export class TabCoordinator {
  private readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private isLeaderFlag = false;
  private lockAbort: AbortController | null = null;
  private onMessageCb?: (msg: CoordinatorMessage) => void;
  private onLeadershipChangeCb?: (isLeader: boolean) => void;

  constructor(tabId?: string) {
    this.tabId =
      tabId ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `tab-${Math.random().toString(36).slice(2)}`);
  }

  get id(): string {
    return this.tabId;
  }

  get isLeader(): boolean {
    return this.isLeaderFlag;
  }

  start(
    orgId: string,
    onMessage?: (msg: CoordinatorMessage) => void,
    onLeadershipChange?: (isLeader: boolean) => void
  ): void {
    this.stop(orgId);
    this.onMessageCb = onMessage;
    this.onLeadershipChangeCb = onLeadershipChange;

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(`argus-monitor-${orgId}`);
      this.channel.onmessage = (ev) => {
        if (ev.data && this.onMessageCb) {
          this.onMessageCb(ev.data as CoordinatorMessage);
        }
      };
    }

    if (typeof navigator !== 'undefined' && navigator.locks) {
      this.lockAbort = new AbortController();
      navigator.locks
        .request(
          `argus_browser_monitor_leader_${orgId}`,
          { mode: 'exclusive', signal: this.lockAbort.signal },
          async () => {
            this.isLeaderFlag = true;
            this.onLeadershipChangeCb?.(true);
            this.broadcast({
              type: 'leader_claimed',
              tabId: this.tabId,
              orgId,
              timestamp: Date.now(),
            });
            await new Promise<void>((resolve) => {
              this.lockAbort?.signal.addEventListener('abort', () => resolve(), { once: true });
            });
          }
        )
        .catch(() => {
          // Lock aborted on stop/unload
        });
    } else {
      // Safe fallback when Web Locks API is unavailable
      this.isLeaderFlag = true;
      this.onLeadershipChangeCb?.(true);
    }
  }

  broadcast(msg: CoordinatorMessage): void {
    try {
      this.channel?.postMessage(msg);
    } catch {
      // Ignore closed channel
    }
  }

  stop(orgId?: string): void {
    if (this.isLeaderFlag && orgId) {
      this.broadcast({
        type: 'leader_released',
        tabId: this.tabId,
        orgId,
        timestamp: Date.now(),
      });
    }
    this.isLeaderFlag = false;
    this.onLeadershipChangeCb?.(false);
    this.lockAbort?.abort();
    this.lockAbort = null;
    this.channel?.close();
    this.channel = null;
  }
}
