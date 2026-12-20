export interface HubAppLink {
  id: "io" | "plan" | "write" | "think" | "why" | "thing" | "books";
  name: string;
  note: string;
  href: string;
}
export declare const HUB_APPS: readonly HubAppLink[];
export declare function readEmbed(
  self: string,
  loc?: { href: string },
  store?: Pick<Storage, "getItem" | "setItem">,
  replace?: (path: string) => void,
  inFrame?: () => boolean,
): boolean;
export declare function openApp(
  self: string,
  id: string,
  assign?: (href: string) => void,
): void;
export declare class HubApps extends HTMLElement {}
export declare function installHub(self: string): void;
