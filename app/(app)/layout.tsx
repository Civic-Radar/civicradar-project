import { AlertNotificationsProvider, TopBar } from "../components/AlertNotifications";
import SearchHighlight from "../components/SearchHighlight";
import SessionGuard from "../components/SessionGuard";
import Sidebar from "../components/Sidebar";
import Tutorial from "../components/Tutorial";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    // Signed-in pages only: SessionGuard sends the user to the login page when the
    // sign-in is missing or has expired (issue #521).
    <SessionGuard>
      {/* SRS-405.7: shares the unseen alert count with the bells and the sidebar. */}
      <AlertNotificationsProvider>
        {/* Stacked (top bar above the page) below 768px; sidebar beside the page from 768px up. */}
        <div className="flex min-h-screen flex-col bg-surface md:flex-row">
          <Sidebar />

          <div className="flex min-w-0 flex-1 flex-col">
            {/* SRS-405.7: the bell for alert notifications, from 768px up. */}
            <TopBar />
            <div className="mx-auto w-full min-w-0 max-w-[1480px] flex-1">
              {/* Highlights searched words when a page is opened from Search. */}
              <SearchHighlight>{children}</SearchHighlight>
            </div>
          </div>
        </div>
        {/* The guided tour: on the first dashboard visit, and from "Take the tour". */}
        <Tutorial />
      </AlertNotificationsProvider>
    </SessionGuard>
  );
}