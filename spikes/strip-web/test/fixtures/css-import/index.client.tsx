// Probe: a plain CSS side-effect import in a plugin client entry.
import "./client/style.css";
export default function contribute() {
  return () => {};
}
