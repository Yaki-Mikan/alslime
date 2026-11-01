import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChatHeader } from './ChatHeader';

it('クイック設定のボタンはいつでも出る', () => {
    const onToggleQuickSettings = vi.fn();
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
            onToggleQuickSettings={onToggleQuickSettings}
            onOpenStatus={() => {}}
            onTogglePrepare={() => {}}
            onOpenJobs={() => {}}
            onSaveTitle={async () => true}
            t={(key) => key}
            keys={{
                status: 'status',
                prepare: 'prepare',
                quickSettings: 'quickSettings',
                jobsRunning: 'jobsRunning',
                titleEdit: 'titleEdit',
                save: 'save',
                cancel: 'cancel',
            }}
        />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'quickSettings' }));
    expect(onToggleQuickSettings).toHaveBeenCalledTimes(1);
});
