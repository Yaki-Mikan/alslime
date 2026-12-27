import { render } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { CodeEditor } from './CodeEditor';

it('読み取り専用の間も外から届いた本文は反映し、解除すると編集できる', () => {
    const onChange = vi.fn();
    const view = render(<CodeEditor value="前" onChange={onChange} readOnly />);
    const editor = EditorView.findFromDOM(view.container.querySelector('.cm-editor') as HTMLElement)!;
    expect(editor.state.readOnly).toBe(true);
    view.rerender(<CodeEditor value="後" onChange={onChange} readOnly />);
    expect(editor.state.doc.toString()).toBe('後');
    expect(onChange).not.toHaveBeenCalled();
    view.rerender(<CodeEditor value="後" onChange={onChange} />);
    expect(editor.state.readOnly).toBe(false);
});
