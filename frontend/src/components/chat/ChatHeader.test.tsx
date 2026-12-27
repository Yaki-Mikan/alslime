import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { ChatHeader } from './ChatHeader';

const renderHeader = (props: Partial<ComponentProps<typeof ChatHeader>> = {}) => {
    render(
        <ChatHeader
            headerRef={() => {}}
            title="新しい会話"
            subtitle=""
            canEditTitle={false}
            showStatus={false}
            runningJobCount={0}
            isPrepareOpen={false}
            isQuickSettingsOpen={false}
            onToggleQuickSettings={() => {}}
            onOpenStatus={() => {}}
            onTogglePrepare={() => {}}
            onOpenJobs={() => {}}
            onSaveTitle={async () => true}
            t={(key) => key}
            keys={{
                status: 'status',
                prepare: 'prepare',
                quickSettings: 'quickSettings',
                summary: 'summary',
                jobsRunning: 'jobsRunning',
                titleEdit: 'titleEdit',
                save: 'save',
                cancel: 'cancel',
            }}
            {...props}
        />,
    );
};

it('クイック設定のボタンはいつでも出る', () => {
    const onToggleQuickSettings = vi.fn();
    renderHeader({ onToggleQuickSettings });
    fireEvent.click(screen.getByRole('button', { name: 'quickSettings' }));
    expect(onToggleQuickSettings).toHaveBeenCalledTimes(1);
});

it('要約のボタンは対応するAIのときだけ出て、要約できないときは押せない', () => {
    renderHeader();
    expect(screen.queryByRole('button', { name: 'summary' })).toBeNull();
    cleanup();

    const onClick = vi.fn();
    renderHeader({ summary: { running: false, disabled: false, title: '', onClick } });
    fireEvent.click(screen.getByRole('button', { name: 'summary' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    cleanup();

    renderHeader({ summary: { running: true, disabled: true, title: '', onClick } });
    expect((screen.getByRole('button', { name: 'summary' }) as HTMLButtonElement).disabled).toBe(true);
});
