import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PaperBook } from '../src/book.js';

function createBookFixture() {
  const book = Object.create(PaperBook.prototype);
  Object.assign(book, {
    stage: { dataset: {} },
    count: 14,
    page: 7,
    curl: 0.83,
    speed: 1,
    animations: new Map(),
    dirty: true,
    group: new THREE.Group(),
    renderer: { shadowMap: {}, render() {} },
    sheets: Array.from({ length: 14 }, (_, i) => ({
      mesh: new THREE.Mesh(),
      uniforms: {
        uProgress: {},
        uDirection: {},
        uBend: {},
        uLift: {},
        uCurl: { value: new THREE.Vector2() },
        uFold: { value: new THREE.Vector2() },
        uRotation: { value: new THREE.Vector2() },
      },
      progress: i < 7 ? 1 : 0,
      angle: 0,
      angleTarget: 0,
      arc: 0,
      arcTarget: 0,
      direction: 1,
      directionTarget: 1,
    })),
  });
  return book;
}

function verifyPileOrdering(book, elapsed) {
  for (let i = 0; i + 1 < book.page; i++) {
    assert.ok(
      book.sheets[i].progress + 1e-8 >= book.sheets[i + 1].progress,
      `Left pile out of order at ${elapsed.toFixed(1)}ms`
    );
  }
  for (let i = book.page; i + 1 < book.count; i++) {
    assert.ok(
      book.sheets[i].progress + 1e-8 >= book.sheets[i + 1].progress,
      `Right pile out of order at ${elapsed.toFixed(1)}ms`
    );
  }
}

for (const direction of [1, -1]) {
  test(`${direction > 0 ? 'forward' : 'backward'} turn preserves pile ordering`, () => {
    const book = createBookFixture();
    book.turn(direction);
    const start = [...book.animations.values()][0].start;
    for (let elapsed = 0; elapsed <= 2500; elapsed += 1000 / 60) {
      book.frame(start + elapsed);
      verifyPileOrdering(book, elapsed);
    }
    assert.equal(book.sheets[direction > 0 ? 7 : 6].progress, direction > 0 ? 1 : 0);
  });

  test(`${direction > 0 ? 'forward' : 'backward'} consecutive turns preserve pile ordering`, () => {
    const book = createBookFixture();
    book.hover = direction > 0 ? book.page : book.page - 1;
    book.turn(direction);
    const start = [...book.animations.values()][0].start;
    assert.equal(book.hover, null);
    let triggeredSecond = false;
    for (let elapsed = 0; elapsed <= 3000; elapsed += 1000 / 60) {
      if (!triggeredSecond && elapsed >= 250) {
        book.turn(direction);
        const index = direction > 0 ? 8 : 5;
        book.animations.get(index).start = start + elapsed;
        triggeredSecond = true;
      }
      book.frame(start + elapsed);
      verifyPileOrdering(book, elapsed);
    }
  });
}
