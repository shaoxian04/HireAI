import { Logo } from "./Nav";
import { ThemeToggle } from "./ThemeToggle";
import "./account.css";

export function AccountHeader() {
  return (
    <header className="account-header">
      <Logo href="/" />
      <ThemeToggle className="bg-surface" />
    </header>
  );
}
