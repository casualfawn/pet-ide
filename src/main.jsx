import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import App from './App.jsx';

// No StrictMode: its double-mount would spawn duplicate shell sessions.
createRoot(document.getElementById('root')).render(<App />);
