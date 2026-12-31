import assert from 'node:assert/strict';
import test from 'node:test';
import { makeWorkTitle, WORK_TITLE_MAX_LENGTH } from '../src/lib/utils.ts';

test('作品标题默认为提示词前 20 个字', () => {
    const prompt = '这是一个用于测试的超长提示词内容，描述了一件商品在阳光下的展示效果';
    assert.equal(WORK_TITLE_MAX_LENGTH, 20);
    assert.equal(makeWorkTitle(prompt), '这是一个用于测试的超长提示词内容，描述了…');
});

test('20 个字以内的提示词原样作为标题并压缩多余空白', () => {
    assert.equal(makeWorkTitle('  夏日   连衣裙展示  '), '夏日 连衣裙展示');
    assert.equal(makeWorkTitle('正好二十个字以内的标题内容'), '正好二十个字以内的标题内容');
});

test('空提示词使用默认标题兜底', () => {
    assert.equal(makeWorkTitle(''), '未命名作品');
    assert.equal(makeWorkTitle(null), '未命名作品');
    assert.equal(makeWorkTitle('   '), '未命名作品');
});

test('按 Unicode 字符截断，不产生半个字符', () => {
    const prompt = '😀'.repeat(25);
    assert.equal(makeWorkTitle(prompt), `${'😀'.repeat(20)}…`);
});