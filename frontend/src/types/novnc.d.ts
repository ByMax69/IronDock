declare module "@novnc/novnc" {
  export default class RFB {
    scaleViewport: boolean;
    resizeSession: boolean;
    clipViewport: boolean;
    background: string;
    qualityLevel: number;
    compressionLevel: number;
    constructor(target: HTMLElement, url: string, options?: Record<string, unknown>);
    addEventListener(event: string, listener: (ev: any) => void): void;
    removeEventListener(event: string, listener: (ev: any) => void): void;
    clipboardPasteFrom(text: string): void;
    sendCredentials(credentials: { username?: string; password?: string; target?: string }): void;
    sendKey(keysym: number, code: string | null, down?: boolean): void;
    sendCtrlAltDel(): void;
    focus(): void;
    disconnect(): void;
  }
}
