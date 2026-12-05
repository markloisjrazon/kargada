// Print / Save-as-PDF buttons on invoices and quotations (kept out of inline
// handlers so the Content-Security-Policy can forbid inline scripts).
document.addEventListener('click', (e) => { if (e.target.closest('[data-print]')) window.print(); });
