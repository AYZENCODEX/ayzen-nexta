/**
 * Nexta app shell.
 *
 * In ayzen-monolith this page was one route in a giant route-config table and
 * the shell rendered inside the monolith's NavShell. Standalone, Nexta owns its
 * own root: every /nexta* path renders the same component (the component reads
 * the path itself and picks the view), which is the exact contract the monolith
 * route table declared, minus two hundred unrelated routes.
 */
import { Route, Switch, useLocation } from "wouter";
import NextaPage from "./pages/nexta/page";
import DevLogin from "./DevLogin";

export default function App() {
  const [location] = useLocation();
  if (location === "/" ) {
    window.history.replaceState(null, "", "/nexta");
  }
  return (
    <Switch>
      <Route path="/login" component={DevLogin} />
      <Route path="/nexta" component={NextaPage} />
      <Route path="/nexta/:rest*" component={NextaPage} />
      <Route component={DevLogin} />
    </Switch>
  );
}
