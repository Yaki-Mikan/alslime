import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../lib/axios';
import { forgetAuthedUrl, getImageUrl, releaseSessionImages, resolveAuthedImageUrl, resolveAuthedUrl } from './comfyui';
import { releaseSessionAudio, resolveAuthedAudioUrl, ttsFinalAudioPath } from './tts';

vi.mock('../lib/axios', () => ({ default: { get: vi.fn() } }));

let live: Set<string>;

beforeEach(() => {
    let count = 0;
    live = new Set();
    vi.mocked(axios.get).mockReset().mockImplementation(async () => ({ data: new Blob() }));
    URL.createObjectURL = vi.fn(() => { const url = `blob:${++count}`; live.add(url); return url; });
    URL.revokeObjectURL = vi.fn((url: string) => { live.delete(url); });
});

const image = (sessionId: string) => resolveAuthedImageUrl('', sessionId, 'a.png');
const audio = (sessionId: string) => resolveAuthedAudioUrl(ttsFinalAudioPath('', sessionId, 'm', 't'));

it.each([
    ['画像', image, (id: string) => releaseSessionImages('', id)],
    ['音声', audio, (id: string) => releaseSessionAudio('', id)],
])('%s は、移る前の会話の分だけを手放す', async (_name, load, release) => {
    const [first, other] = [await load('s1'), await load('s10')];
    expect(await load('s1')).toBe(first);
    release('s1');
    expect(live).toEqual(new Set([other]));
    expect(await load('s10')).toBe(other);

    // 前の会話へ戻ったら取得し直す
    expect(await load('s1')).not.toBe(first);
    release('s1');
    release('s10');
    expect(live.size).toBe(0);
});

it.each([
    ['画像', image, (id: string) => releaseSessionImages('', id)],
    ['音声', audio, (id: string) => releaseSessionAudio('', id)],
])('%s は、会話を移った後に届いた分を残さない', async (_name, load, release) => {
    let arrive!: () => void;
    vi.mocked(axios.get).mockImplementationOnce(() => new Promise(resolve => { arrive = () => resolve({ data: new Blob() }); }));
    const pending = load('s2');
    release('s2');
    arrive();
    await expect(pending).rejects.toThrow();
    expect(live.size).toBe(0);
    release('s2');
});

it('同じ画像を同時に取得しても、手放せない分を残さない', async () => {
    const [a, b] = await Promise.all([image('s3'), image('s3')]);
    expect(a).toBe(b);
    releaseSessionImages('', 's3');
    expect(live.size).toBe(0);
});

it('参照画像は会話を移っても残す', async () => {
    const reference = await resolveAuthedUrl('/api/comfyui/api-service/user-appearance/reference-images/1');
    releaseSessionImages('', 's4');
    expect(live).toEqual(new Set([reference]));
    forgetAuthedUrl('/api/comfyui/api-service/user-appearance/reference-images/1');
    expect(getImageUrl('', 's4', '')).toBe('/api/comfyui/images/s4/');
});
