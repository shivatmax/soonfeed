/** Phone or desktop: one choice for every screen that shows a post in its place. */
import { useTheme } from "@/lib/theme";
import { Icon } from "@/ui";
import { type Device, type Look, useView } from "./live";

/** Phones first: both feeds fit side by side, and it is where most posts are read. */
export const useDevice = (): Device => useView().device ?? "phone";
/** Light or dark: like the app itself until one is picked. */
export const useLook = (): Look => { const app = useTheme(), { look } = useView(); return look ?? app; };
export const SIZES = [
  { value: "phone", label: <span className="size"><Icon name="phone" size={18} />Phone</span> },
  { value: "desktop", label: <span className="size"><Icon name="desktop" size={18} />Desktop</span> },
] as const;
