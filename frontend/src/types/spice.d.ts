declare module "@spice-project/spice-html5" {
  export interface SpiceMainConnOptions {
    uri: string;
    screen_id: string;
    password?: string;
    message_id?: string;
    onerror?: (err: any) => void;
    onsuccess?: () => void;
    onagent?: (conn: any) => void;
  }

  export class SpiceMainConn {
    constructor(options: SpiceMainConnOptions);
    stop(): void;
  }

  export function sendCtrlAltDel(): void;
  export function resize_helper(conn: any): void;
}
