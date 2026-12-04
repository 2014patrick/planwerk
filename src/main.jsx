import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
// Design-Grundlage des gemeinsamen Kerns (Farben, Schrift, hell/dunkel) – vor Planwerks eigenem CSS
import '../vendor/sphere-core/design/tokens.css';
import '../vendor/sphere-core/ui/app-leiste/app-leiste.css';
import './styles.css';
import { AppProvider } from './store.jsx';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <AppProvider>
    <App />
  </AppProvider>,
);
