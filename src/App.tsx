import { useMemo, useState } from 'react';
import { GOOGLE_CLIENT_ID, APPS_SCRIPT_URL, getSavedSpreadsheetId, hasClientId, saveSpreadsheetId } from './config';
import { GoogleAuth } from './storage/googleAuth';
import { DemoStorage, GoogleSheetsStorage, type StorageService } from './storage/storage';
import { DataProvider } from './storage/DataContext';
import { demoDB } from './lib/seed';
import { clearSnapshot } from './lib/cache';
import ConnectScreen from './features/setup/ConnectScreen';
import AppShell from './components/layout/AppShell';

const SA_SHEET = (import.meta.env.VITE_SPREADSHEET_ID ?? '').trim();

export default function App() {
  if (APPS_SCRIPT_URL && SA_SHEET) return <ScriptApp spreadsheetId={SA_SHEET} />;
  return <OAuthApp />;
}

/** No sign-in: every request goes through the Apps Script web app. */
function ScriptApp({ spreadsheetId }: { spreadsheetId: string }) {
  const storage = useMemo(() => new GoogleSheetsStorage(null, spreadsheetId), [spreadsheetId]);
  return (
    <DataProvider key={spreadsheetId} storage={storage}>
      <AppShell />
    </DataProvider>
  );
}

function OAuthApp() {
  const auth = useMemo(() => (hasClientId() ? new GoogleAuth(GOOGLE_CLIENT_ID) : null), []);
  const [storage, setStorage] = useState<StorageService | null>(null);

  if (!storage) {
    return (
      <ConnectScreen
        auth={auth}
        savedId={getSavedSpreadsheetId()}
        onReady={(id) => { saveSpreadsheetId(id); setStorage(new GoogleSheetsStorage(auth!, id)); }}
        onDemo={() => setStorage(new DemoStorage(demoDB()))}
      />
    );
  }

  const disconnect = (forget: boolean) => {
    if (forget) { saveSpreadsheetId(null); if (storage instanceof GoogleSheetsStorage) void clearSnapshot(`sheet:${storage.id}`); }
    if (storage.kind === 'google') auth?.signOut();
    setStorage(null);
  };

  return (
    <DataProvider key={storage instanceof GoogleSheetsStorage ? storage.id : 'demo'} storage={storage}>
      <AppShell onDisconnect={disconnect} />
    </DataProvider>
  );
}
