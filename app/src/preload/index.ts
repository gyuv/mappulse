import { contextBridge, ipcRenderer } from "electron";

export interface ApiInterface {
  startScrape(req: any): Promise<any>;
  getJobs(): Promise<any[]>;
  deleteJob(id: string): Promise<void>;
  cancelJob(id: string): Promise<void>;
  pauseJob(id: string): Promise<void>;
  resumeJob(id: string): Promise<void>;
  getJobSummary(id: string): Promise<any>;
  getJobTiles(id: string): Promise<any[]>;
  getResults(id: string, page?: { limit?: number; offset?: number }): Promise<any>;
  exportResults(id: string): Promise<string>;
  checkPlaywrightInstalled(): Promise<boolean>;
  installPlaywright(): Promise<void>;
  openDataFolder(): Promise<void>;
  getAppInfo(): Promise<Record<string, string>>;
  getSelectorHealth(): Promise<any[]>;
  getReviewStats(placeRef?: string): Promise<any>;
  checkForUpdate(): Promise<{ triggered: boolean }>;
  installUpdate(): Promise<void>;
  onEvent(event: string, callback: (...args: any[]) => void): () => void;
}

const api: ApiInterface = {
  startScrape: (req) => ipcRenderer.invoke("scrape:start", req),
  getJobs: () => ipcRenderer.invoke("scrape:jobs"),
  deleteJob: (id) => ipcRenderer.invoke("scrape:delete", id),
  cancelJob: (id) => ipcRenderer.invoke("scrape:cancel", id),
  pauseJob: (id) => ipcRenderer.invoke("scrape:pause", id),
  resumeJob: (id) => ipcRenderer.invoke("scrape:resume", id),
  getJobSummary: (id) => ipcRenderer.invoke("scrape:summary", id),
  getJobTiles: (id) => ipcRenderer.invoke("scrape:tiles", id),
  getResults: (id, page) => ipcRenderer.invoke("scrape:results", id, page),
  exportResults: (id) => ipcRenderer.invoke("scrape:export", id),

  checkPlaywrightInstalled: () => ipcRenderer.invoke("playwright:check"),
  installPlaywright: () => ipcRenderer.invoke("playwright:install"),

  openDataFolder: () => ipcRenderer.invoke("app:openDataFolder"),
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  checkForUpdate: () => ipcRenderer.invoke("app:checkUpdate"),
  installUpdate: () => ipcRenderer.invoke("app:installUpdate"),

  getSelectorHealth: () => ipcRenderer.invoke("telemetry:stats"),
  getReviewStats: (placeRef) => ipcRenderer.invoke("reviews:stats", placeRef),

  onEvent: (event, callback) => {
    const handler = (_e: any, ...args: any[]) => callback(...args);
    ipcRenderer.on(event, handler);
    return () => {
      ipcRenderer.removeListener(event, handler);
    };
  },
};

contextBridge.exposeInMainWorld("api", api);
