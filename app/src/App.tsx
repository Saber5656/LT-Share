import { useLayoutEffect, useState } from "react";
import { AppContext } from "./app/context.ts";
import { useController } from "./app/controller.ts";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { Toast } from "./components/chrome.tsx";
import { hasSeenWelcome } from "./lib/welcome.ts";
import { Composer } from "./screens/Composer.tsx";
import { DraftDetail, History } from "./screens/History.tsx";
import { PostSheet } from "./screens/PostSheet.tsx";
import { Welcome } from "./screens/Welcome.tsx";

export function App() {
  const [firstRun] = useState(() => !hasSeenWelcome());
  const app = useController(firstRun);
  const { route } = app.nav.entry;
  useLayoutEffect(() => { window.scrollTo({ top: 0 }); }, [route]);

  return (
    <AppContext.Provider value={app}>
      <ErrorBoundary onReset={() => app.nav.replace({view:"composer"})}>
        <div className="app">
          <div className="app-body">
            {route.view === "composer" && <Composer />}
            {route.view === "history" && <History />}
            {route.view === "detail" && <DraftDetail draftId={route.draftId} />}
            {route.view === "welcome" && <Welcome />}
            <PostSheet />
          </div>
          <Toast />
        </div>
      </ErrorBoundary>
    </AppContext.Provider>
  );
}
