// What a check asks the stand-in backend to hold.

export interface ScenarioTab {
  path: string;
  content: string;
  encoding?: string;
  markdownMode?: "live" | "preview";
}

export interface Scenario {
  theme: "light" | "dark";
  tabs: ScenarioTab[];
  /** Makes it a folder window with the search view open. */
  folder?: boolean;
}

declare global {
  interface Window {
    scenario: Scenario;
    /** Sends a command as the native menu would. */
    menu(id: string): Promise<void>;
  }
}
