import * as THREE from 'three';
import { PaperBook } from './book.js';
import {
  ensureInitialLibrary,
  listBooks,
  saveBook,
  deleteBook,
  createSampleBook,
} from './library.js';
import './style.css';

const $ = id => document.getElementById(id);
const loader = new THREE.TextureLoader();

let book = null;
let currentBook = null;
let autoTimer;
let automatic = false;
let activeTextures = [];
let activeUrls = []; // Mirrors currentBook.pages ('blank' | dataUrl | '/assets/...')
const ownedTextures = new Set();
let pendingSideIndex = null;
let multiMode = 'add'; // 'add' | 'replace'
let spreadMode = 'current'; // 'current' | 'add'
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function stopAuto() {
  automatic = false;
  clearTimeout(autoTimer);
  $('auto').setAttribute('aria-pressed', 'false');
  $('auto').innerHTML = 'Autoplay <span>▷</span>';
}

function play() {
  if (!automatic || !book) return;
  if (book.page === book.count) book.reset();
  book.turn(1);
  autoTimer = setTimeout(play, 1700 / book.speed);
}

function visibleSides(page, count) {
  return {
    left: page > 0 ? page * 2 - 1 : -1,
    right: page < count ? page * 2 : -1,
  };
}

function disposeTexture(tex) {
  if (tex && ownedTextures.has(tex)) {
    tex.dispose();
    ownedTextures.delete(tex);
  }
}

function disposeAllActiveTextures() {
  activeTextures.forEach(disposeTexture);
  activeTextures = [];
  activeUrls = [];
}

function createBlankTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 705;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f5f5ee';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  ownedTextures.add(texture);
  return texture;
}

function makeBlankThumbUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 165;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f5f5ee';
  ctx.fillRect(0, 0, 120, 165);
  return canvas.toDataURL('image/png');
}

const BLANK_THUMB = makeBlankThumbUrl();

function drawCoverFit(ctx, img, targetW, targetH) {
  ctx.fillStyle = '#f5f5ee';
  ctx.fillRect(0, 0, targetW, targetH);
  const imgRatio = img.width / img.height;
  const targetRatio = targetW / targetH;
  let dw, dh, dx, dy;
  if (imgRatio > targetRatio) {
    dh = targetH;
    dw = targetH * imgRatio;
    dx = (targetW - dw) / 2;
    dy = 0;
  } else {
    dw = targetW;
    dh = targetW / imgRatio;
    dx = 0;
    dy = (targetH - dh) / 2;
  }
  ctx.drawImage(img, dx, dy, dw, dh);
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Failed to load ${file.name}`));
    };
    img.src = url;
  });
}

async function fileToPageData(file) {
  const img = await loadImageFile(file);
  const targetW = 1024;
  const targetH = 1410;
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  drawCoverFit(canvas.getContext('2d'), img, targetW, targetH);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  ownedTextures.add(texture);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  return { texture, url: dataUrl };
}

async function fileToSpreadData(file) {
  const img = await loadImageFile(file);
  const pageW = 1024;
  const pageH = 1410;
  const spreadCanvas = document.createElement('canvas');
  spreadCanvas.width = pageW * 2;
  spreadCanvas.height = pageH;
  drawCoverFit(spreadCanvas.getContext('2d'), img, pageW * 2, pageH);

  const createHalf = offsetX => {
    const half = document.createElement('canvas');
    half.width = pageW;
    half.height = pageH;
    half.getContext('2d').drawImage(spreadCanvas, offsetX, 0, pageW, pageH, 0, 0, pageW, pageH);
    const texture = new THREE.CanvasTexture(half);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    ownedTextures.add(texture);
    return { texture, url: half.toDataURL('image/jpeg', 0.88) };
  };

  return {
    left: createHalf(0),
    right: createHalf(pageW),
  };
}

async function urlToTexture(url) {
  if (!url || url === 'blank') {
    return createBlankTexture();
  }
  try {
    const texture = await loader.loadAsync(url);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    ownedTextures.add(texture);
    return texture;
  } catch {
    return createBlankTexture();
  }
}

function updateGridHighlight() {
  if (!book) return;
  const { left, right } = visibleSides(book.page, book.count);
  const buttons = $('page-grid').querySelectorAll('.page-thumb');
  buttons.forEach((btn, idx) => {
    btn.classList.toggle('active', idx === left || idx === right);
  });
}

function renderPageGrid() {
  const grid = $('page-grid');
  grid.innerHTML = '';
  $('page-count-input').value = String(activeUrls.length);
  activeUrls.forEach((url, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'page-thumb';
    btn.setAttribute('role', 'listitem');
    btn.title = `Change page ${String(i + 1).padStart(2, '0')}`;
    const img = document.createElement('img');
    img.src = url === 'blank' ? BLANK_THUMB : url;
    img.alt = `Page ${i + 1}`;
    const label = document.createElement('span');
    label.textContent = String(i + 1).padStart(2, '0');
    btn.append(img, label);
    btn.addEventListener('click', () => {
      pendingSideIndex = i;
      $('img-single').value = '';
      $('img-single').click();
    });
    grid.append(btn);
  });
  updateGridHighlight();
}

function setPage(page, count) {
  $('pages').textContent = page === 0 ? 'Cover / 01' : page === count ? `${count * 2} / Back cover` : `${String(page * 2).padStart(2, '0')} — ${String(page * 2 + 1).padStart(2, '0')}`;
  $('prev').disabled = page === 0;
  $('next').disabled = page === count;
  const { left, right } = visibleSides(page, count);
  $('replace-left').disabled = left < 0;
  $('replace-right').disabled = right < 0;
  $('spread-current').disabled = left < 0 || right < 0;
  $('replace-left').textContent = left >= 0 ? `Replace Left (${String(left + 1).padStart(2, '0')})` : 'Replace Left';
  $('replace-right').textContent = right >= 0 ? `Replace Right (${String(right + 1).padStart(2, '0')})` : 'Replace Right';
  updateGridHighlight();
}

async function persistCurrentBook() {
  if (!currentBook) return;
  currentBook.pages = [...activeUrls];
  await saveBook(currentBook);
}

function closePagesPanel() {
  $('pages-panel').hidden = true;
  $('pages-btn').setAttribute('aria-expanded', 'false');
}

function togglePagesPanel() {
  const panel = $('pages-panel');
  const willOpen = panel.hidden;
  panel.hidden = !willOpen;
  $('pages-btn').setAttribute('aria-expanded', String(willOpen));
}

let libraryBooks = [];
let focusedBook = null;
let carouselDragged = false;

function updateCarouselCurve() {
  const grid = $('books-grid');
  const cards = Array.from(grid.querySelectorAll('.book-card'));
  if (cards.length === 0) {
    focusedBook = null;
    $('carousel-focus-bar').hidden = true;
    return;
  }

  const gridRect = grid.getBoundingClientRect();
  const centerX = gridRect.left + gridRect.width / 2;
  let closestIdx = 0;
  let closestDist = Infinity;

  cards.forEach((card, idx) => {
    const rect = card.getBoundingClientRect();
    const cardCenter = rect.left + rect.width / 2;
    const rawOffset = (cardCenter - centerX) / 252;
    const d = Math.max(-2.6, Math.min(2.6, rawOffset));
    const absD = Math.abs(d);

    if (absD < closestDist) {
      closestDist = absD;
      closestIdx = idx;
    }

    const angleY = -d * 18;
    const scale = 0.9 + Math.min(2.0, absD) * 0.14;
    const shiftZ = Math.min(2.2, absD) * 36;
    card.style.transform = `translateZ(${shiftZ.toFixed(1)}px) rotateY(${angleY.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
    card.style.zIndex = String(Math.round(10 + absD * 10));
  });

  cards.forEach((card, idx) => card.classList.toggle('is-center', idx === closestIdx));
  focusedBook = libraryBooks[closestIdx] || null;

  if (focusedBook) {
    $('carousel-focus-bar').hidden = false;
    $('focus-purpose').textContent = focusedBook.purpose || 'Artbook';
    $('focus-title').textContent = focusedBook.title;
    $('focus-pages').textContent = `${focusedBook.pages.length} pages`;
  }
}

async function renderLibrary() {
  const books = await listBooks();
  libraryBooks = books;
  const grid = $('books-grid');
  grid.innerHTML = '';
  const hasBooks = books.length > 0;
  $('empty-library').hidden = hasBooks;
  $('carousel-wrap').hidden = !hasBooks;
  $('carousel-focus-bar').hidden = !hasBooks;

  $('landing-book-count').textContent = `${books.length} ${books.length === 1 ? 'Book' : 'Books'}`;
  books.forEach(item => {
    const card = document.createElement('article');
    card.className = 'book-card';

    const cover = document.createElement('div');
    cover.className = 'book-cover';
    cover.addEventListener('click', () => {
      if (carouselDragged) return;
      if (card.classList.contains('is-center')) {
        openBookReader(item);
      } else {
        card.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    });

    const shadow = document.createElement('div');
    shadow.className = 'book-3d-shadow';

    const book3d = document.createElement('div');
    book3d.className = 'book-3d';
    const stackPx = Math.max(8, Math.min(22, Math.round(item.pages.length * 0.65)));
    book3d.style.setProperty('--stack', `${stackPx}px`);

    const back = document.createElement('div');
    back.className = 'book-3d-back';
    const pagesRight = document.createElement('div');
    pagesRight.className = 'book-3d-pages-right';
    const pagesBottom = document.createElement('div');
    pagesBottom.className = 'book-3d-pages-bottom';
    const peek = document.createElement('div');
    peek.className = 'book-3d-peek';
    const spine = document.createElement('div');
    spine.className = 'book-3d-spine';
    const front = document.createElement('div');
    front.className = 'book-3d-front';

    const makeBlankCoverEl = () => {
      const blankCover = document.createElement('div');
      blankCover.className = 'book-3d-blank';
      blankCover.textContent = item.title;
      return blankCover;
    };

    const firstPage = item.pages?.[0];
    if (firstPage && firstPage !== 'blank' && !firstPage.startsWith('/assets/')) {
      const img = document.createElement('img');
      img.src = firstPage;
      img.alt = `${item.title} cover`;
      img.onerror = () => {
        img.remove();
        front.append(makeBlankCoverEl());
      };
      front.append(img);
    } else {
      front.append(makeBlankCoverEl());
    }

    book3d.append(back, pagesRight, pagesBottom, peek, spine, front);

    const badge = document.createElement('span');
    badge.className = 'book-badge';
    badge.textContent = item.purpose || 'Artbook';
    cover.append(shadow, book3d, badge);

    card.append(cover);
    grid.append(card);
  });

  requestAnimationFrame(() => updateCarouselCurve());
}

async function showLanding() {
  stopAuto();
  closePagesPanel();
  if (book) {
    book.dispose();
    book = null;
  }
  disposeAllActiveTextures();
  currentBook = null;
  $('reader-view').hidden = true;
  $('home-view').hidden = true;
  $('app-header').hidden = true;
  $('landing-view').hidden = false;
  $('error').hidden = true;
  await renderLibrary();
}

async function showHome() {
  stopAuto();
  closePagesPanel();
  if (book) {
    book.dispose();
    book = null;
  }
  disposeAllActiveTextures();
  currentBook = null;
  $('landing-view').hidden = true;
  $('reader-view').hidden = true;
  $('app-header').hidden = false;
  $('home-view').hidden = false;
  $('back-to-library').hidden = true;
  $('header-new-book').hidden = false;
  $('error').hidden = true;
  await renderLibrary();
}

async function openBookReader(bookRecord) {
  stopAuto();
  closePagesPanel();
  if (book) {
    book.dispose();
    book = null;
  }
  disposeAllActiveTextures();

  currentBook = { ...bookRecord, pages: [...bookRecord.pages] };
  $('landing-view').hidden = true;
  $('home-view').hidden = true;
  $('app-header').hidden = false;
  $('reader-view').hidden = false;
  $('header-new-book').hidden = true;
  $('back-to-library').hidden = false;
  $('book-purpose-label').textContent = currentBook.purpose || 'Artbook';
  $('book-title-heading').textContent = currentBook.title;
  $('error').hidden = true;
  $('loading').hidden = false;

  const total = currentBook.pages.length;
  let loaded = 0;
  $('loaded').textContent = `0 / ${total}`;

  try {
    activeUrls = [...currentBook.pages];
    const textures = new Array(total);
    let next = 0;
    async function worker() {
      while (next < total) {
        const i = next++;
        textures[i] = await urlToTexture(activeUrls[i]);
        $('loaded').textContent = `${++loaded} / ${total}`;
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    activeTextures = textures;

    book = new PaperBook($('stage'), activeTextures, setPage);
    book.onManual = stopAuto;
    if (reducedMotion.matches) {
      book.speed = 2;
      $('speed').value = '2';
    } else {
      $('speed').value = '1';
    }
    $('curl').value = String(book.curl);
    $('wireframe').checked = false;
    book.reset();
    renderPageGrid();
    $('loading').hidden = true;
    $('stage').dataset.state = 'ready';
  } catch (error) {
    console.error(error);
    $('loading').hidden = true;
    $('error').hidden = false;
    $('error').textContent = `Unable to open "${currentBook.title}": ${error?.message || 'Failed to initialize 3D view'}.`;
    $('stage').dataset.state = 'error';
  }
}

async function applyPageCount(rawCount) {
  if (!book) return;
  const normalized = Math.max(2, Math.min(100, Math.ceil(rawCount / 2) * 2));
  $('page-count-input').value = String(normalized);
  if (normalized === activeUrls.length) return;
  stopAuto();

  if (normalized > activeUrls.length) {
    while (activeUrls.length < normalized) {
      activeTextures.push(createBlankTexture());
      activeUrls.push('blank');
    }
  } else {
    for (let i = normalized; i < activeTextures.length; i++) {
      disposeTexture(activeTextures[i]);
    }
    activeTextures = activeTextures.slice(0, normalized);
    activeUrls = activeUrls.slice(0, normalized);
  }

  const newCount = normalized / 2;
  book.setTextures(activeTextures, Math.min(book.page, newCount));
  renderPageGrid();
  await persistCurrentBook();
}

function openCreateModal() {
  $('create-book-form').reset();
  $('new-book-pages').value = '12';
  $('create-modal').hidden = false;
  $('new-book-title').focus();
}

function closeCreateModal() {
  $('create-modal').hidden = true;
}

async function init() {
  await ensureInitialLibrary();
  await renderLibrary();

  $('landing-cta').addEventListener('click', showHome);
  $('nav-my-books').addEventListener('click', showHome);
  $('nav-create').addEventListener('click', async () => {
    await showHome();
    openCreateModal();
  });
  $('home-link').addEventListener('click', showLanding);
  $('back-to-library').addEventListener('click', showHome);
  $('header-new-book').addEventListener('click', openCreateModal);
  $('empty-new-book').addEventListener('click', openCreateModal);
  $('cancel-create').addEventListener('click', closeCreateModal);
  $('modal-cancel-btn').addEventListener('click', closeCreateModal);

  // Curved 3D carousel scrolling, wheel, drag, and arrow controls
  const booksGrid = $('books-grid');
  let curveRaf = 0;
  booksGrid.addEventListener('scroll', () => {
    if (curveRaf) return;
    curveRaf = requestAnimationFrame(() => {
      curveRaf = 0;
      updateCarouselCurve();
    });
  });
  window.addEventListener('resize', () => {
    if (!$('home-view').hidden) updateCarouselCurve();
  });
  booksGrid.addEventListener('wheel', e => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      booksGrid.scrollLeft += e.deltaY * 1.1;
    }
  }, { passive: false });

  let dragStartX = 0;
  let dragStartScroll = 0;
  let pointerDown = false;
  booksGrid.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    pointerDown = true;
    carouselDragged = false;
    dragStartX = e.clientX;
    dragStartScroll = booksGrid.scrollLeft;
    booksGrid.classList.add('dragging');
  });
  window.addEventListener('pointermove', e => {
    if (!pointerDown) return;
    const dx = e.clientX - dragStartX;
    if (Math.abs(dx) > 5) carouselDragged = true;
    booksGrid.scrollLeft = dragStartScroll - dx;
  });
  window.addEventListener('pointerup', () => {
    if (!pointerDown) return;
    pointerDown = false;
    booksGrid.classList.remove('dragging');
    setTimeout(() => { carouselDragged = false; }, 50);
  });

  $('carousel-prev').addEventListener('click', () => {
    booksGrid.scrollBy({ left: -252, behavior: 'smooth' });
  });
  $('carousel-next').addEventListener('click', () => {
    booksGrid.scrollBy({ left: 252, behavior: 'smooth' });
  });
  $('focus-open').addEventListener('click', () => {
    if (focusedBook) openBookReader(focusedBook);
  });
  $('focus-delete').addEventListener('click', async () => {
    if (!focusedBook) return;
    await deleteBook(focusedBook.id);
    await renderLibrary();
  });

  $('restore-sample').addEventListener('click', async () => {
    const sample = createSampleBook();
    await saveBook(sample);
    await renderLibrary();
  });

  $('create-book-form').addEventListener('submit', async e => {
    e.preventDefault();
    const title = $('new-book-title').value.trim() || 'Untitled Book';
    const purpose = $('new-book-purpose').value;
    const rawPages = Number($('new-book-pages').value) || 12;
    const totalPages = Math.max(2, Math.min(100, Math.ceil(rawPages / 2) * 2));
    const files = Array.from($('new-book-images').files || []);

    const pages = [];
    for (let i = 0; i < Math.min(files.length, totalPages); i++) {
      const { texture, url } = await fileToPageData(files[i]);
      texture.dispose();
      ownedTextures.delete(texture);
      pages.push(url);
    }
    while (pages.length < totalPages) {
      pages.push('blank');
    }

    const now = Date.now();
    const newBook = {
      id: `book-${now}`,
      title,
      purpose,
      pages,
      createdAt: now,
      updatedAt: now,
    };
    await saveBook(newBook);
    closeCreateModal();
    await openBookReader(newBook);
  });

  // Reader controls
  $('prev').addEventListener('click', () => { stopAuto(); book?.turn(-1); });
  $('next').addEventListener('click', () => { stopAuto(); book?.turn(1); });
  $('reset').addEventListener('click', () => { stopAuto(); book?.reset(); });
  $('auto').addEventListener('click', () => {
    if (!book) return;
    if (automatic) return stopAuto();
    automatic = true;
    $('auto').setAttribute('aria-pressed', 'true');
    $('auto').innerHTML = 'Pause <span>Ⅱ</span>';
    play();
  });
  $('curl').addEventListener('input', e => {
    if (!book) return;
    book.curl = Number(e.target.value);
    book.sheets.forEach(s => { s.arcTarget = book.curl; });
    book.dirty = true;
  });
  $('speed').addEventListener('input', e => {
    if (book) book.speed = Number(e.target.value);
  });
  $('wireframe').addEventListener('change', e => {
    book?.setWireframe(e.target.checked);
  });

  $('pages-btn').addEventListener('click', togglePagesPanel);
  $('close-pages-panel').addEventListener('click', closePagesPanel);

  $('apply-page-count').addEventListener('click', () => {
    const val = Number($('page-count-input').value) || activeUrls.length;
    applyPageCount(val);
  });
  $('page-count-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = Number($('page-count-input').value) || activeUrls.length;
      applyPageCount(val);
    }
  });

  $('replace-left').addEventListener('click', () => {
    if (!book) return;
    const { left } = visibleSides(book.page, book.count);
    if (left < 0) return;
    pendingSideIndex = left;
    $('img-single').value = '';
    $('img-single').click();
  });
  $('replace-right').addEventListener('click', () => {
    if (!book) return;
    const { right } = visibleSides(book.page, book.count);
    if (right < 0) return;
    pendingSideIndex = right;
    $('img-single').value = '';
    $('img-single').click();
  });
  $('spread-current').addEventListener('click', () => {
    if (!book) return;
    const { left, right } = visibleSides(book.page, book.count);
    if (left < 0 || right < 0) return;
    spreadMode = 'current';
    $('img-spread').value = '';
    $('img-spread').click();
  });
  $('add-spread').addEventListener('click', () => {
    if (!book) return;
    spreadMode = 'add';
    $('img-spread').value = '';
    $('img-spread').click();
  });
  $('add-pages').addEventListener('click', () => {
    if (!book) return;
    multiMode = 'add';
    $('img-multi').value = '';
    $('img-multi').click();
  });
  $('replace-all').addEventListener('click', () => {
    if (!book) return;
    multiMode = 'replace';
    $('img-multi').value = '';
    $('img-multi').click();
  });

  $('img-single').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file || pendingSideIndex === null || !book) return;
    stopAuto();
    const { texture, url } = await fileToPageData(file);
    disposeTexture(activeTextures[pendingSideIndex]);
    activeTextures[pendingSideIndex] = texture;
    activeUrls[pendingSideIndex] = url;
    book.setPageTexture(pendingSideIndex, texture);
    renderPageGrid();
    pendingSideIndex = null;
    await persistCurrentBook();
  });

  $('img-spread').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file || !book) return;
    stopAuto();
    const { left, right } = await fileToSpreadData(file);
    if (spreadMode === 'current') {
      const sides = visibleSides(book.page, book.count);
      if (sides.left < 0 || sides.right < 0) return;
      disposeTexture(activeTextures[sides.left]);
      disposeTexture(activeTextures[sides.right]);
      activeTextures[sides.left] = left.texture;
      activeUrls[sides.left] = left.url;
      activeTextures[sides.right] = right.texture;
      activeUrls[sides.right] = right.url;
      book.setPageTexture(sides.left, left.texture);
      book.setPageTexture(sides.right, right.texture);
    } else {
      const lastIndex = activeUrls.length - 1;
      if (lastIndex >= 0 && activeUrls[lastIndex] === 'blank') {
        disposeTexture(activeTextures[lastIndex]);
        activeTextures[lastIndex] = left.texture;
        activeUrls[lastIndex] = left.url;
      } else {
        activeTextures.push(createBlankTexture(), left.texture);
        activeUrls.push('blank', left.url);
      }
      activeTextures.push(right.texture, createBlankTexture());
      activeUrls.push(right.url, 'blank');
      const newSpreadPage = activeUrls.length / 2 - 1;
      book.setTextures(activeTextures, newSpreadPage);
    }
    renderPageGrid();
    await persistCurrentBook();
  });

  $('img-multi').addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || !book) return;
    stopAuto();
    const items = await Promise.all(files.map(fileToPageData));
    if (multiMode === 'replace') {
      disposeAllActiveTextures();
      activeTextures = items.map(item => item.texture);
      activeUrls = items.map(item => item.url);
      if (activeUrls.length % 2 === 1) {
        activeTextures.push(createBlankTexture());
        activeUrls.push('blank');
      }
      book.setTextures(activeTextures, Math.floor(Math.ceil(activeTextures.length / 2) / 2));
    } else {
      items.forEach(item => {
        activeTextures.push(item.texture);
        activeUrls.push(item.url);
      });
      if (activeUrls.length % 2 === 1) {
        activeTextures.push(createBlankTexture());
        activeUrls.push('blank');
      }
      book.setTextures(activeTextures, book.page);
    }
    renderPageGrid();
    await persistCurrentBook();
  });

  window.addEventListener('keydown', e => {
    if ($('reader-view').hidden || !book) return;
    if (e.target.matches('input, select') || !['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) return;
    e.preventDefault();
    stopAuto();
    if (e.key === 'Home') book.reset();
    else book.turn(e.key === 'ArrowRight' ? 1 : -1);
  });

  document.addEventListener('visibilitychange', () => {
    clearTimeout(autoTimer);
    if (!document.hidden && automatic && book) autoTimer = setTimeout(play, 1000);
  });
}

init();
if (import.meta.hot) import.meta.hot.dispose(() => {
  stopAuto();
  book?.dispose();
  disposeAllActiveTextures();
});
