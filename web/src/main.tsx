import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { SessionProvider } from './lib/session';
import { BASE, keepInsideBase } from './lib/base';
import './styles.css';

// Under billing's bare-number address the site is in /stock (lib/base.ts).
keepInsideBase();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter basename={BASE || undefined}>
        <App />
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
