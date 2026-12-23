import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tailwind.css';
import './styles/index.css';
import './styles/modal-fix.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error("Root container '#root' not found.");
}

createRoot(container).render(<App />);
