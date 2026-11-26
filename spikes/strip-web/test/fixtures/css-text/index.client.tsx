// Probe: CSS imported as text through an import attribute, to be injected from JS.
import css from "./client/style.css" with { type: "text" };
export const styles = css;
export default function contribute() {
  return () => {};
}
