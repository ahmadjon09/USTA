import { createRoot } from 'react-dom/client';
import { App } from './app';
import { registerPwa } from './pwa';
import { applyTopicsTheme } from './theme';
import './styles.css';

applyTopicsTheme();
registerPwa();
createRoot(document.getElementById('root')!).render(<App />);
