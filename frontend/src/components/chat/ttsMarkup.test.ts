import { describe, expect, it } from 'vitest';
import { stripTTSTags } from './ttsMarkup';

// Go 側（alslime-core/emojistyle/emojistyle_test.go の TestStripTags）と同じ例。
describe('stripTTSTags', () => {
    const tags = ['whisper', 'emphasis', 'soft'];
    const cases: Array<[string, string, string]> = [
        ['範囲を囲むタグは中身を残す', '<whisper>ここだけの話</whisper>です', 'ここだけの話です'],
        ['入れ子', '<soft><emphasis>あ</emphasis>い</soft>', 'あい'],
        ['角括弧の演技指示', '[soft breathy giggle]こんにちは[calm, matter-of-fact]。', 'こんにちは。'],
        ['アポストロフィとハイフン', "[don't rush, half-whispered]はい", 'はい'],
        ['日本語の入った角括弧は残す', '[キャラクター別パラメータ情報]と[注1]', '[キャラクター別パラメータ情報]と[注1]'],
        ['英字の無い角括弧は残す', '[ , ]と[]', '[ , ]と[]'],
        ['大文字で始まる角括弧はシステムの印として残す', '[CurrentDateTime]12時[/CurrentDateTime][MASKED][DONE]', '[CurrentDateTime]12時[/CurrentDateTime][MASKED][DONE]'],
        ['空白で始まる角括弧は残す', '[ calm]', '[ calm]'],
        ['一覧に無いタグは残す', '<b>太字</b>', '<b>太字</b>'],
        ['空文字', '', ''],
    ];
    it.each(cases)('%s', (_name, input, want) => {
        expect(stripTTSTags(input, tags)).toBe(want);
    });

    it('一覧が空なら何も取り除かない', () => {
        expect(stripTTSTags('<whisper>[calm]はい</whisper>', [])).toBe('<whisper>[calm]はい</whisper>');
    });
});
