import * as THREE from 'three';
import { createPaperMaterial } from './paper-material.js';

const clamp = THREE.MathUtils.clamp;
const smoothstep01 = t => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const damp = (from, to, dt, tau) => THREE.MathUtils.lerp(from, to, 1 - Math.exp(-dt / tau));

export class PaperBook {
  constructor(stage, textures, onChange) {
    this.stage = stage;
    this.onChange = onChange;
    this.textures = [...textures];
    this.count = Math.max(1, Math.ceil(textures.length / 2));
    this.page = Math.floor(this.count / 2);
    this.curl = 0.83;
    this.speed = 1;
    this.wireframe = false;
    this.animations = new Map();
    this.abort = new AbortController();
    this.dirty = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
    this.camera.position.set(0, 0, 3.1);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.canvas = this.renderer.domElement;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'Interactive 3D book. Drag left or right to turn pages, or use arrow keys.');
    stage.append(this.canvas);

    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9ca79b, 2.0));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
    keyLight.position.set(-3.5, 1.3, 4.1);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    Object.assign(keyLight.shadow.camera, { left: -1.65, right: 1.65, top: 1.05, bottom: -1.05, near: 1, far: 8 });
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.001;
    keyLight.shadow.radius = 3;
    this.scene.add(keyLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.ShadowMaterial({ opacity: 0.11 })
    );
    floor.position.z = -0.015;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.sheets = Array.from({ length: this.count }, (_, i) =>
      this.createSheet(i, textures[i * 2], textures[i * 2 + 1] ?? textures[i * 2])
    );

    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.hit = new THREE.Vector3();
    this.pointerNdc = new THREE.Vector2();
    this.bindPointer();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(stage);
    this.resize();

    this.visible = true;
    this.intersectionObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.updateLoop();
    });
    this.intersectionObserver.observe(stage);

    document.addEventListener('visibilitychange', () => this.updateLoop(), { signal: this.abort.signal });
    this.canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      this.renderer.setAnimationLoop(null);
      this.stopHold();
      this.gesture = null;
      stage.dataset.state = 'recovering';
    }, { signal: this.abort.signal });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.dirty = true;
      stage.dataset.state = 'ready';
      this.updateLoop();
    }, { signal: this.abort.signal });

    this.updateLoop();
    this.emit();
  }

  createSheet(index, front, back) {
    const { material, depth, uniforms } = createPaperMaterial(front, back);
    material.wireframe = this.wireframe;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.377, 64, 88), material);
    mesh.customDepthMaterial = depth;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return {
      mesh,
      uniforms,
      progress: index < this.page ? 1 : 0,
      angle: 0,
      angleTarget: 0,
      arc: 0,
      arcTarget: 0,
      direction: 1,
      directionTarget: 1,
    };
  }

  setPageTexture(sideIndex, texture) {
    const sheetIndex = Math.floor(sideIndex / 2);
    const sheet = this.sheets[sheetIndex];
    if (!sheet || !texture) return false;
    this.textures[sideIndex] = texture;
    if (sideIndex % 2 === 0) {
      sheet.mesh.material.map = texture;
      sheet.mesh.material.needsUpdate = true;
    } else {
      sheet.uniforms.uReverse.value = texture;
    }
    this.dirty = true;
    return true;
  }

  setTextures(newTextures, targetPage = Math.min(this.page, Math.ceil(newTextures.length / 2))) {
    this.stopHold();
    const pointer = this.gesture?.pointerId;
    this.gesture = null;
    if (pointer !== undefined && this.canvas.hasPointerCapture(pointer)) {
      this.canvas.releasePointerCapture(pointer);
    }
    this.animations.clear();
    this.hover = null;
    for (const s of this.sheets) {
      this.group.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
      s.mesh.customDepthMaterial?.dispose();
    }
    this.textures = [...newTextures];
    this.count = Math.max(1, Math.ceil(newTextures.length / 2));
    this.page = clamp(targetPage, 0, this.count);
    this.group.position.x = this.page === 0 ? -0.5 : this.page === this.count ? 0.5 : 0;
    this.sheets = Array.from({ length: this.count }, (_, i) => {
      const front = newTextures[i * 2];
      const back = newTextures[i * 2 + 1] ?? front;
      return this.createSheet(i, front, back);
    });
    this.dirty = true;
    this.emit();
  }

  resize() {
    const { width, height } = this.stage.getBoundingClientRect();
    this.camera.aspect = width / Math.max(1, height);
    this.viewHeight = Math.max(1.377 / 0.8, 2.3 / this.camera.aspect);
    this.camera.fov = (2 * Math.atan(this.viewHeight / 2 / 3.1) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.dirty = true;
  }

  updateLoop() {
    this.previousTime = 0;
    this.dirty = true;
    const active = !document.hidden && this.visible && !this.renderer.getContext().isContextLost();
    this.renderer.setAnimationLoop(active ? time => this.frame(time) : null);
  }

  point(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.ray.setFromCamera(this.pointerNdc, this.camera);
    this.ray.ray.intersectPlane(this.plane, this.hit);
    return { x: this.hit.x - this.group.position.x, y: this.hit.y };
  }

  curve(sheet, pt) {
    const angle = clamp(-Math.atan2(pt.y, Math.abs(pt.x) + 0.15) * 0.48, -0.68, 0.68);
    sheet.angleTarget = angle;
    sheet.arcTarget = this.curl * (0.94 + Math.abs(pt.y) * 0.08);
  }

  bindPointer() {
    const on = (type, handler, opts = {}) =>
      this.canvas.addEventListener(type, handler, { ...opts, signal: this.abort.signal });

    on('pointerdown', event => {
      if (event.button !== 0 || this.gesture) return;
      const pt = this.point(event);
      if (Math.abs(pt.x) > 1.08 || Math.abs(pt.y) > 0.75) return;
      const forward = pt.x >= 0;
      const index = forward ? this.page : this.page - 1;
      const sheet = this.sheets[index];
      if (!sheet) return;
      this.onManual?.();
      this.hover = null;
      this.animations.delete(index);
      this.curve(sheet, pt);
      sheet.directionTarget = forward ? 1 : -1;
      this.gesture = {
        index,
        forward,
        startX: event.clientX,
        startY: event.clientY,
        base: sheet.progress,
        target: sheet.progress,
        moved: false,
        speed: 0,
        held: false,
        pointerId: event.pointerId,
      };
      this.canvas.setPointerCapture(event.pointerId);
      this.holdTimer = setTimeout(() => this.repeatHold(), 230);
      this.dirty = true;
    });

    on('pointermove', event => {
      const g = this.gesture;
      if (!g) {
        const pt = this.point(event);
        const index = pt.x >= 0 ? this.page : this.page - 1;
        this.hover =
          Math.abs(pt.x) < 1.04 && Math.abs(pt.y) < 0.71 && !this.animations.has(index)
            ? index
            : null;
        if (this.hover !== null && this.sheets[index]) {
          this.curve(this.sheets[index], pt);
        }
        return;
      }
      if (g.pointerId !== event.pointerId) return;
      const dx = event.clientX - g.startX;
      const dy = event.clientY - g.startY;
      if (Math.hypot(dx, dy) > 6) {
        g.moved = true;
        this.stopHold();
      }
      if (g.held) return;
      const rect = this.canvas.getBoundingClientRect();
      const sheetPixels = rect.height / this.viewHeight;
      g.target = clamp(g.base - dx / (sheetPixels * 1.4), 0, 1);
      this.curve(this.sheets[g.index], this.point(event));
      this.dirty = true;
    });

    const release = event => {
      const g = this.gesture;
      if (!g || g.pointerId !== event.pointerId) return;
      this.stopHold();
      this.gesture = null;
      this.hover = null;
      if (this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
      if (g.held) return;
      const displacement = g.forward ? g.target - g.base : g.base - g.target;
      const launch = g.forward ? g.speed : -g.speed;
      const commit = event.type !== 'pointercancel' && (!g.moved || displacement > 0.18 || launch > 0.7);
      const target = commit ? Number(g.forward) : Number(!g.forward);
      if (commit) this.page += g.forward ? 1 : -1;
      this.animate(g.index, target, g.speed);
      this.emit();
    };

    on('pointerup', release);
    on('pointercancel', release);
    on('pointerleave', () => { this.hover = null; });
    on('lostpointercapture', () => {
      if (!this.gesture) return;
      const g = this.gesture;
      this.gesture = null;
      this.stopHold();
      if (!g.held) this.animate(g.index, Number(!g.forward), 0);
    });
  }

  repeatHold() {
    const g = this.gesture;
    if (!g || g.moved) return;
    g.held = true;
    this.turn(g.forward ? 1 : -1, true);
    if ((g.forward && this.page < this.count) || (!g.forward && this.page > 0)) {
      this.holdTimer = setTimeout(() => this.repeatHold(), Math.max(115, 240 / this.speed));
    }
  }

  stopHold() {
    clearTimeout(this.holdTimer);
  }

  animate(index, target, velocity = 0) {
    const sheet = this.sheets[index];
    if (!sheet) return;
    const distance = Math.abs(target - sheet.progress);
    const duration = Math.max(0.22, 1.05 * Math.sqrt(distance)) / this.speed;
    const launch = distance < 0.001 ? 0 : clamp((velocity * duration) / (target - sheet.progress), 0, 2.3);
    this.animations.set(index, {
      from: sheet.progress,
      to: target,
      start: performance.now(),
      duration: duration * 1000,
      launch,
    });
    this.dirty = true;
  }

  turn(direction, holding = false) {
    if (this.gesture && !holding) return false;
    const forward = direction > 0;
    const index = forward ? this.page : this.page - 1;
    const sheet = this.sheets[index];
    if (!sheet) return false;
    this.hover = null;
    sheet.directionTarget = forward ? 1 : -1;
    if (!holding) {
      this.curve(sheet, { x: 0.9, y: -0.25 });
    } else if (this.gesture && this.sheets[this.gesture.index]) {
      this.curve(sheet, { x: 0.9, y: this.sheets[this.gesture.index].angleTarget * -1.5 });
    }
    this.page += forward ? 1 : -1;
    this.animate(index, Number(forward));
    this.emit();
    return true;
  }

  reset() {
    this.stopHold();
    const pointer = this.gesture?.pointerId;
    this.gesture = null;
    if (pointer !== undefined && this.canvas.hasPointerCapture(pointer)) {
      this.canvas.releasePointerCapture(pointer);
    }
    this.animations.clear();
    const opening = Math.floor(this.count / 2);
    this.page = opening;
    this.hover = null;
    this.group.position.x = 0;
    this.sheets.forEach((s, i) => {
      s.progress = i < opening ? 1 : 0;
      s.arc = s.arcTarget = 0;
      s.angle = s.angleTarget = 0;
    });
    this.dirty = true;
    this.emit();
  }

  emit() {
    this.stage.dataset.page = String(this.page);
    this.onChange?.(this.page, this.count);
  }

  frame(time) {
    const dt = this.previousTime ? Math.min((time - this.previousTime) / 1000, 0.05) : 1 / 60;
    this.previousTime = time;
    let moving = this.animations.size > 0 || Boolean(this.gesture);

    for (const [i, anim] of this.animations) {
      const t = clamp((time - anim.start) / anim.duration, 0, 1);
      const curve = (t ** 3 - 2 * t ** 2 + t) * anim.launch + smoothstep01(t);
      this.sheets[i].progress = THREE.MathUtils.lerp(anim.from, anim.to, curve);
      if (t >= 1) {
        this.animations.delete(i);
        this.dirty = true;
      }
    }

    if (this.gesture && !this.gesture.held) {
      const sheet = this.sheets[this.gesture.index];
      const next = damp(sheet.progress, this.gesture.target, dt, 0.12);
      this.gesture.speed = (next - sheet.progress) / Math.max(0.001, dt);
      sheet.progress = next;
    }

    for (let i = 0; i < this.count; i++) {
      const sheet = this.sheets[i];
      if (!this.animations.has(i) && this.gesture?.index !== i) {
        let rest = i < this.page ? 1 : 0;
        if (i === this.hover) rest += (i < this.page ? -1 : 1) * 0.025;
        if (Math.abs(sheet.progress - rest) > 0.00005) {
          sheet.progress = damp(sheet.progress, rest, dt, 0.28);
          moving = true;
        } else {
          sheet.progress = rest;
        }
      }

      for (const [key, tau] of [['angle', 0.09], ['arc', 0.1], ['direction', 0.13]]) {
        const target = sheet[key + 'Target'];
        if (Math.abs(sheet[key] - target) > 0.00005) {
          sheet[key] = damp(sheet[key], target, dt, tau);
          moving = true;
        } else {
          sheet[key] = target;
        }
      }

      const p = sheet.progress;
      const angle = sheet.angle;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const curlLength = 1 - 0.6885 * Math.sin(Math.abs(angle));
      const curlStart = 1 - curlLength;
      const bend = Math.sin(p * Math.PI) * Math.PI * sheet.arc;
      const edgeDistance = Math.max(0, cos + sin * (0.6885 * Math.sign(sin)) - curlStart);
      const cornerAngle = (edgeDistance / curlLength) * bend;
      const rotation =
        p * Math.PI +
        sheet.direction *
          edgeDistance *
          (Math.abs(cornerAngle) < 0.0001 ? 0 : (1 - Math.cos(cornerAngle)) / cornerAngle) *
          0.5;

      const u = sheet.uniforms;
      u.uProgress.value = p;
      u.uDirection.value = sheet.direction;
      u.uBend.value = bend;
      u.uLift.value =
        0.31 +
        0.69 * THREE.MathUtils.lerp((this.count - 1 - i) / Math.max(1, this.count - 1), i / Math.max(1, this.count - 1), p);
      u.uCurl.value.set(curlStart, curlLength);
      u.uFold.value.set(cos, sin);
      u.uRotation.value.set(Math.cos(rotation), Math.sin(rotation));

      sheet.mesh.position.z = THREE.MathUtils.lerp(this.count - 1 - i, i, p) * 0.00015;
      const depth = i < this.page ? this.page - 1 - i : i - this.page;
      sheet.mesh.castShadow = depth < 3 || this.animations.has(i);
      sheet.mesh.renderOrder = depth;
    }

    const targetX = this.page === 0 ? -0.5 : this.page === this.count ? 0.5 : 0;
    if (Math.abs(this.group.position.x - targetX) > 0.0001) {
      this.group.position.x = damp(this.group.position.x, targetX, dt, 0.25);
      moving = true;
    }

    this.stage.dataset.animating = String(moving);
    if (moving || this.dirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
  }

  setWireframe(enabled) {
    this.wireframe = enabled;
    this.sheets.forEach(s => {
      s.mesh.material.wireframe = enabled;
    });
    this.dirty = true;
  }

  dispose() {
    this.stopHold();
    this.abort.abort();
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    this.renderer.setAnimationLoop(null);
    this.scene.traverse(obj => {
      obj.geometry?.dispose();
      obj.material?.dispose();
      obj.customDepthMaterial?.dispose();
    });
    this.renderer.dispose();
    this.canvas.remove();
  }
}
