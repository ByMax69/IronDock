declare module "@novnc/novnc" {
  export default class RFB {
    scaleViewport: boolean;
    resizeSession: boolean;
    background: string;
    constructor(target: HTMLElement, url: string, options?: Record<string, unknown>);
    addEventListener(event: string, listener: (ev: any) => void): void;
    removeEventListener(event: string, listener: (ev: any) => void): void;
    sendCtrlAltDel(): void;
    disconnect(): void;
  }
}
