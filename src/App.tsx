import { HashRouter, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { Button, EmptyState } from "./components/ui";
import { FolderOpen } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Dashboard } from "./pages/Dashboard";
import { Documents } from "./pages/Documents";
import { Reminders } from "./pages/Reminders";
import { Subscriptions } from "./pages/Subscriptions";
import { Bills } from "./pages/Bills";
import { Warranties } from "./pages/Warranties";
import { Vault } from "./pages/Vault";
import { SearchPage } from "./pages/SearchPage";
import { Settings } from "./pages/Settings";

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="documents" element={<Documents />} />
          <Route path="reminders" element={<Reminders />} />
          <Route path="subscriptions" element={<Subscriptions />} />
          <Route path="bills" element={<Bills />} />
          <Route path="warranties" element={<Warranties />} />
          <Route path="vault" element={<Vault />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}

function NotFound() {
  const navigate = useNavigate();
  return (
    <EmptyState
      icon={<FolderOpen className="size-5" />}
      title="Page not found"
      description="That section does not exist in LifeAdmin."
      action={<Button onClick={() => navigate("/")}>Go to dashboard</Button>}
      className="py-24"
    />
  );
}
