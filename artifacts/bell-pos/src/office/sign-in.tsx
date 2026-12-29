// The administrator's sign-in.
import { useOfficeSignIn } from '@workspace/api-client-react';
import { PinScreen } from '@/pin-screen';
import { errorText } from '@/session';

export function AdminSignIn({ onSignIn, isDark, onToggleTheme }: { onSignIn: (token: string) => void; isDark: boolean; onToggleTheme: () => void }) {
  const signIn = useOfficeSignIn();
  return <PinScreen testId="screen-admin-pin" eyebrow="BELL ADMINISTRATOR" title="Back office." instruction="Enter your administrator password." min={8} max={32}
    dark={isDark} themeControl={{ testId: 'button-office-theme', onToggle: onToggleTheme }}
    busy={signIn.isPending} error={signIn.isError ? errorText(signIn.error) : ''}
    onSubmit={(code) => signIn.mutate({ data: { code } }, { onSuccess: (session) => onSignIn(session.token) })} />;
}
