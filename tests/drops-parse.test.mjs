import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, SERVERS } from '../src/drops/parse.js';

test('副本', () => {
  assert.deepEqual(classify('測甲** 已從 格倫貝爾納 那獲得了 專用魔力賦予卷軸 - 斯奈塔 . (CHANNEL3)'),
    { kind: '副本', name: '測甲**', boss: '格倫貝爾納', item: '專用魔力賦予卷軸 - 斯奈塔', channel: 3 });
});

test('製作', () => {
  assert.deepEqual(classify('ab** 已成功製作 靈魂解放者治癒魔杖 . (CHANNEL4)'),
    { kind: '製作', name: 'ab**', item: '靈魂解放者治癒魔杖', channel: 4 });
});

test('其他 (從箱子獲得)', () => {
  assert.deepEqual(classify('示範角色從箱子獲得專用魔力賦予卷軸 - 昏迷道具.'),
    { kind: '其他', name: '示範角色', item: '專用魔力賦予卷軸 - 昏迷' });
});

test('轉蛋', () => {
  assert.deepEqual(classify('範例玩家獲得索菲毛線編織假髮(男性用)道具.'),
    { kind: '轉蛋', name: '範例玩家', item: '索菲毛線編織假髮(男性用)' });
});

test('other sentences and empty → null', () => {
  assert.equal(classify('Tiunjiun成為了第一位一代宗師.恭喜!'), null);
  assert.equal(classify(''), null);
});

test('喀輪巴斯深淵 and 喀輪巴斯 are distinct bosses', () => {
  const a = classify('測甲** 已從 喀輪巴斯深淵 那獲得了 某物 . (CHANNEL1)');
  const b = classify('測甲** 已從 喀輪巴斯 那獲得了 某物 . (CHANNEL1)');
  assert.equal(a.boss, '喀輪巴斯深淵');
  assert.equal(b.boss, '喀輪巴斯');
});

test('signed item names', () => {
  const r = classify('測甲** 已從 格倫貝爾納 那獲得了 組合效果治癒強化 +1 卷軸 . (CHANNEL2)');
  assert.equal(r.item, '組合效果治癒強化 +1 卷軸');
  assert.equal(r.channel, 2);
});

test('SERVERS', () => {
  assert.deepEqual(SERVERS, ['娜歐', '貝婷', '愛麗沙']);
});
