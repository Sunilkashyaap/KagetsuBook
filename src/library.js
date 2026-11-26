const DB_NAME = 'kagetsu-books-db';
const DB_VERSION = 1;
const STORE_NAME = 'books';
const SEEDED_KEY = 'kagetsu_library_seeded_v1';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listBooks() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const books = (req.result || []).sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(books);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getBook(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBook(book) {
  const db = await openDB();
  const record = { ...book, updatedAt: Date.now() };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteBook(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function createSampleBook() {
  const now = Date.now();
  return {
    id: 'starter-book',
    title: 'My First Book',
    purpose: 'Artbook',
    pages: Array(12).fill('blank'),
    createdAt: now,
    updatedAt: now,
  };
}

export async function ensureInitialLibrary() {
  const books = await listBooks();
  // Clean up any legacy sample-specimen entries pointing to removed /assets/ files
  const migrated = [];
  for (const b of books) {
    if (b.pages?.some(p => typeof p === 'string' && p.startsWith('/assets/'))) {
      b.pages = b.pages.map(p => (typeof p === 'string' && p.startsWith('/assets/') ? 'blank' : p));
      if (b.id === 'sample-specimen' && b.title === 'Sample Type Specimen') {
        b.title = 'My First Book';
      }
      await saveBook(b);
    }
    migrated.push(b);
  }
  if (migrated.length === 0 && !localStorage.getItem(SEEDED_KEY)) {
    const sample = createSampleBook();
    await saveBook(sample);
    localStorage.setItem(SEEDED_KEY, '1');
    return [sample];
  }
  localStorage.setItem(SEEDED_KEY, '1');
  return migrated;
}

