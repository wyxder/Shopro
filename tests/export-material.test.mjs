import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExportMaterialPayload } from '../src/lib/exportMaterial.ts';

test('导出素材载荷：type 固定为 video，满足 materials 表类型约束', () => {
  const payload = buildExportMaterialPayload({
    userId: 'user-1',
    title: '秋季外套带货成片',
    url: 'https://cdn.example.com/materials/user-1/exports/a.mp4',
    sizeBytes: 13.5 * 1024 * 1024,
    durationSec: 30,
    resolution: '1080p',
  });
  assert.equal(payload.type, 'video');
  assert.equal(payload.user_id, 'user-1');
  assert.equal(payload.name, '秋季外套带货成片');
  assert.equal(payload.url, 'https://cdn.example.com/materials/user-1/exports/a.mp4');
  assert.equal(payload.size, 14155776);
  assert.equal(payload.duration_sec, 30);
  assert.deepEqual(payload.tags, ['剪辑导出', '成片', '1080P']);
});

test('导出素材载荷：空标题回退、负数尺寸归零、720P 标签大写', () => {
  const payload = buildExportMaterialPayload({
    userId: 'user-2',
    title: '   ',
    url: '/Video/CreatOK_2.mp4',
    sizeBytes: -10,
    durationSec: 12.6,
    resolution: '720p',
  });
  assert.equal(payload.name, '未命名剪辑成片');
  assert.equal(payload.size, 0);
  assert.equal(payload.duration_sec, 13);
  assert.ok(payload.tags.includes('720P'));
});