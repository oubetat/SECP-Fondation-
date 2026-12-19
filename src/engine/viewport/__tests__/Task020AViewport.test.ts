import { describe, it, expect, vi } from 'vitest';
import { EngineeringTessellationEngine } from '../EngineeringTessellationEngine276';
import { EngineeringCamera } from '../EngineeringCamera276';
import { Professional3DViewportEngine } from '../Professional3DViewportEngine276';
import { EngineeringHitTester } from '../EngineeringHitTester277';
import { EngineeringSelectionSystem } from '../EngineeringSelectionSystem277';
import { HardAcceptanceGate276 } from '../HardAcceptanceGate276';
import { HardAcceptanceGate277 } from '../HardAcceptanceGate277';
import { SelectionEvent } from '../SelectionTypes277';
import { PersistentEntityId } from '../ViewportTypes276';
import * as cryptoPolyfill from '../../../polyfills/crypto';

describe('TASK-020A — Wave 1 Viewport Closure (Gate276 + Gate277 + pureSha256)', () => {
  // 1. tessellateBox geometry & boundingBox
  it('1. tessellateBox generates 24 vertices, 36 indices, Float32Array/Uint32Array, and centered boundingBox', () => {
    const tess = new EngineeringTessellationEngine();
    const buf = tess.tessellateBox('BODY-BOX-1', 10, 4, 6);

    expect(buf.positions).toBeInstanceOf(Float32Array);
    expect(buf.normals).toBeInstanceOf(Float32Array);
    expect(buf.indices).toBeInstanceOf(Uint32Array);
    expect(buf.vertexCount).toBe(24);
    expect(buf.triangleCount).toBe(12);
    expect(buf.positions.length).toBe(24 * 3);
    expect(buf.normals.length).toBe(24 * 3);
    expect(buf.indices.length).toBe(36);
    expect(buf.boundingBox).toEqual({
      min: [-5, -2, -3],
      max: [5, 2, 3],
    });
  });

  // 2. tessellateBox fail-closed validation
  it('2. tessellateBox rejects negative, zero, NaN, and Infinity dimensions (fail-closed)', () => {
    const tess = new EngineeringTessellationEngine();
    expect(() => tess.tessellateBox('B-NEG', -1, 2, 3)).toThrow(RangeError);
    expect(() => tess.tessellateBox('B-ZERO', 1, 0, 3)).toThrow(RangeError);
    expect(() => tess.tessellateBox('B-NAN', Number.NaN, 2, 3)).toThrow(RangeError);
    expect(() => tess.tessellateBox('B-INF', 1, 2, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => tess.tessellateBox('   ', 1, 2, 3)).toThrow(RangeError);
  });

  // 3. cache hit returns exact same Float32Array reference
  it('3. tessellateBox cache hit returns the exact same Float32Array reference and tracks hits/misses', () => {
    const tess = new EngineeringTessellationEngine();
    const first = tess.tessellateBox('PART-1', 2, 2, 2);
    const second = tess.tessellateBox('PART-1', 2, 2, 2);

    expect(second).toBe(first);
    expect(second.positions).toBe(first.positions);
    expect(second.indices).toBe(first.indices);
    expect(tess.getCacheStats()).toMatchObject({
      entryCount: 1,
      hits: 1,
      misses: 1,
    });

    // Changing dimensions recomputes & replaces cache entry
    const resized = tess.tessellateBox('PART-1', 4, 2, 2);
    expect(resized).not.toBe(first);
    expect(resized.boundingBox.max[0]).toBe(2);
    expect(tess.invalidate('PART-1')).toBe(true);
    expect(tess.getCachedBuffer('PART-1')).toBeNull();
  });

  // 4. setPreset updates preset and canonical vectors
  it('4. EngineeringCamera.setPreset updates preset and canonical position/target/up vectors', () => {
    const cam = new EngineeringCamera('ISOMETRIC');
    const isoPos = cam.getState().position;

    cam.setPreset('TOP');
    const top = cam.getState();
    expect(top.preset).toBe('TOP');
    expect(top.position).not.toEqual(isoPos);
    expect(top.position[1]).toBeGreaterThan(0);
    expect(top.position[0]).toBe(0);
    expect(top.position[2]).toBe(0);

    expect(() => cam.setPreset('INVALID_PRESET')).toThrow(RangeError);
  });

  // 5. getState returns immutable copy
  it('5. EngineeringCamera.getState returns a defensive immutable snapshot', () => {
    const cam = new EngineeringCamera('FRONT');
    const s = cam.getState();
    s.preset = 'MUTATED';
    s.position[0] = 99999;
    s.target[1] = -99999;
    s.up[2] = 42;

    const fresh = cam.getState();
    expect(fresh.preset).toBe('FRONT');
    expect(fresh.position[0]).toBe(0);
    expect(fresh.target[1]).toBe(0);
    expect(fresh.up[2]).toBe(0);
  });

  // 6. checkOcclusion — AABB between camera and point
  it('6. checkOcclusion reports occluded: true when an AABB lies between camera and target point', () => {
    const cam = new EngineeringCamera('FRONT'); // position [0, 0, 100]
    const res = cam.checkOcclusion(
      [0, 0, 0],
      [{ id: 'WALL-1', min: [-5, -5, 20], max: [5, 5, 30] }]
    );
    expect(res.occluded).toBe(true);
    expect(res.occluderId).toBe('WALL-1');
    expect(res.hitDistance).toBeCloseTo(70, 5);
    expect(res.targetDistance).toBeCloseTo(100, 5);
  });

  // 7. checkOcclusion — AABB behind camera or behind target
  it('7. checkOcclusion reports occluded: false when AABBs are behind camera or beyond target', () => {
    const cam = new EngineeringCamera('FRONT'); // position [0, 0, 100]
    const behindCam = cam.checkOcclusion(
      [0, 0, 0],
      [{ id: 'BEHIND-CAM', min: [-5, -5, 120], max: [5, 5, 140] }]
    );
    expect(behindCam.occluded).toBe(false);

    const behindTarget = cam.checkOcclusion(
      [0, 0, 0],
      [{ id: 'BEHIND-TARGET', min: [-5, -5, -40], max: [5, 5, -20] }]
    );
    expect(behindTarget.occluded).toBe(false);
  });

  // 8. GPU picking encode/decode round-trip + buffer readback
  it('8. encodePickingColor -> decodePickingColor round-trips accurately including readGpuPickingBuffer', () => {
    const hitTester = new EngineeringHitTester();
    expect(hitTester.encodePickingColor(1)).toEqual([0, 0, 1]);
    expect(hitTester.decodePickingColor(0, 0, 1)).toBe(1);

    const bigId = 0x123456;
    const rgb = hitTester.encodePickingColor(bigId);
    expect(rgb).toEqual([0x12, 0x34, 0x56]);
    expect(hitTester.decodePickingColor(rgb[0], rgb[1], rgb[2])).toBe(bigId);

    // 2x2 RGBA buffer; pixel (1, 0) holds bigId
    const rgba = new Uint8Array(2 * 2 * 4);
    rgba[4] = rgb[0];
    rgba[5] = rgb[1];
    rgba[6] = rgb[2];
    rgba[7] = 255;
    const read = hitTester.readGpuPickingBuffer(rgba, 2, 2, 1, 0, { [bigId]: 'FACE-42' });
    expect(read).toEqual({ pickId: bigId, rgb, entityId: 'FACE-42' });

    // Background pixel (0, 0) -> null; out-of-bounds & short buffer -> null
    expect(hitTester.readGpuPickingBuffer(rgba, 2, 2, 0, 0)).toBeNull();
    expect(hitTester.readGpuPickingBuffer(rgba, 2, 2, 5, 0)).toBeNull();
    expect(hitTester.readGpuPickingBuffer(new Uint8Array(4), 2, 2, 0, 0)).toBeNull();
  });

  // 9. decodePickingColor background / invalid bytes -> null
  it('9. decodePickingColor returns null for background (0,0,0) and invalid channel values', () => {
    const hitTester = new EngineeringHitTester();
    expect(hitTester.decodePickingColor(0, 0, 0)).toBeNull();
    expect(hitTester.decodePickingColor(-1, 0, 1)).toBeNull();
    expect(hitTester.decodePickingColor(256, 0, 0)).toBeNull();
    expect(hitTester.decodePickingColor(1.5, 0, 0)).toBeNull();
  });

  // 10. encodePickingColor out of range -> throw
  it('10. encodePickingColor throws RangeError for 0, negative, float, or > 0xFFFFFF', () => {
    const hitTester = new EngineeringHitTester();
    expect(() => hitTester.encodePickingColor(0)).toThrow(RangeError);
    expect(() => hitTester.encodePickingColor(-5)).toThrow(RangeError);
    expect(() => hitTester.encodePickingColor(1.25)).toThrow(RangeError);
    expect(() => hitTester.encodePickingColor(0xffffff + 1)).toThrow(RangeError);
  });

  // 11. syncFromTree([entity]) emits CHANGED with source='TREE'
  it('11. syncFromTree([entity]) updates activeEntity and emits CHANGED with source=TREE', () => {
    const sys = new EngineeringSelectionSystem('REV-277.1');
    const events: SelectionEvent[] = [];
    sys.addListener(e => events.push(e));

    const entity: PersistentEntityId = {
      entityId: 'TREE-FACE-001',
      entityType: 'FACE',
      parentPartId: 'PART-P001',
      parentBodyId: 'BODY-B001',
    };
    sys.syncFromTree([entity]);

    expect(sys.getState().activeEntity?.entityId).toBe('TREE-FACE-001');
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('CHANGED');
    expect(events[0].source).toBe('TREE');
    expect(events[0].entities).toEqual([entity]);
  });

  // 12. syncFromTree([]) emits CLEARED with source='TREE'
  it('12. syncFromTree([]) clears selection and emits CLEARED with source=TREE', () => {
    const sys = new EngineeringSelectionSystem('REV-277.1');
    const events: SelectionEvent[] = [];
    sys.addListener(e => events.push(e));

    sys.syncFromTree([
      { entityId: 'TREE-EDGE-001', entityType: 'EDGE', parentPartId: 'PART-P001', parentBodyId: 'BODY-B001' },
    ]);
    sys.syncFromTree([]);

    expect(sys.getState().selectedEntities).toHaveLength(0);
    expect(sys.getState().activeEntity).toBeNull();
    expect(events[1].type).toBe('CLEARED');
    expect(events[1].source).toBe('TREE');
  });

  // 13. default notify source remains 'VIEWPORT'
  it('13. select() without source argument continues emitting source=VIEWPORT (backward compatible)', () => {
    const sys = new EngineeringSelectionSystem('REV-277.1');
    const events: SelectionEvent[] = [];
    sys.addListener(e => events.push(e));

    sys.select({
      entityId: 'FACE-001',
      entityType: 'FACE',
      distance: 10,
      point: [0, 0, 0],
      parentPartId: 'PART-P001',
      parentBodyId: 'BODY-B001',
      isVisualOnly: false,
    });

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('CHANGED');
    expect(events[0].source).toBe('VIEWPORT');
  });

  // 14. pureSha256 deterministic snapshot signature (Option A: timestamp excluded)
  it('14. createEvidenceSnapshot produces identical 64-hex SHA-256 signature for identical viewport state', () => {
    const engine = new Professional3DViewportEngine();
    const s1 = engine.createEvidenceSnapshot();
    const s2 = engine.createEvidenceSnapshot();

    expect(s1.digitalSignatureSHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(s2.digitalSignatureSHA256).toBe(s1.digitalSignatureSHA256);

    // Changing state invalidates/changes signature
    engine.setDisplayMode('WIREFRAME');
    const s3 = engine.createEvidenceSnapshot();
    expect(s3.digitalSignatureSHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(s3.digitalSignatureSHA256).not.toBe(s1.digitalSignatureSHA256);
  });

  // 15. signature is not fake Math.random prefix
  it('15. digitalSignatureSHA256 is not the legacy fake sha256-evid- prefix', () => {
    const engine = new Professional3DViewportEngine();
    const snap = engine.createEvidenceSnapshot();
    expect(snap.digitalSignatureSHA256?.startsWith('sha256-evid-')).toBe(false);
    expect(snap.digitalSignatureSHA256).toHaveLength(64);
  });

  // 16. negative test: mock pureSha256 proves snapshot delegates to pureSha256 and fails strict hex audit
  it('16. negative: mocking pureSha256 with a fake digest causes SHA-256 format audit failure', () => {
    const spy = vi.spyOn(cryptoPolyfill, 'pureSha256').mockReturnValue('FAKE-SIGNATURE-NOT-SHA256');
    try {
      const engine = new Professional3DViewportEngine();
      const snap = engine.createEvidenceSnapshot();
      expect(spy).toHaveBeenCalledTimes(1);
      const isValidSha256Hex = /^[0-9a-f]{64}$/.test(snap.digitalSignatureSHA256 ?? '');
      expect(isValidSha256Hex).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  // 17. Gate276 5/5 PASS
  it('17. HardAcceptanceGate276.runGate() passes 5/5 (PASSED)', () => {
    const report = HardAcceptanceGate276.runGate();
    expect(report.status).toBe('PASSED');
    expect(report.verdict).toBe('PASS');
    expect(report.scorePercentage).toBe(100);
    expect(report.testResults).toHaveLength(5);
    expect(report.testResults.every(r => r.passed)).toBe(true);
  });

  // 18. Gate277 15/15 PASS
  it('18. HardAcceptanceGate277.evaluate() passes 15/15 (PASSED)', () => {
    const report = HardAcceptanceGate277.evaluate();
    expect(report.status).toBe('PASSED');
    expect(report.score).toBe(100);
    expect(report.testResults).toHaveLength(15);
    expect(report.testResults.every(r => r.passed)).toBe(true);
  });
});
