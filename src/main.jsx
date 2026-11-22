import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import '@fontsource/share-tech-mono/400.css';
import '@fontsource/orbitron/500.css';
import '@fontsource/orbitron/700.css';
import '@fontsource/silkscreen/400.css';
import '@fontsource/silkscreen/700.css';
import '@fontsource/pixelify-sans/400.css';
import '@fontsource/pixelify-sans/500.css';
import './styles.css';
import App from './App.jsx';

// No StrictMode: its double-mount would spawn duplicate shell sessions.
createRoot(document.getElementById('root')).render(<App />);
