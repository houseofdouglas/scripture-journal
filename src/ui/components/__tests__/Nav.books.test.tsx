// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockUseAuth = vi.fn();
vi.mock("../../lib/auth-context", () => ({ useAuth: () => mockUseAuth() }));

import { Nav } from "../Nav";
import { ProjectProvider } from "../../lib/project-context";
import { stubMemoryLocalStorage } from "../../lib/__tests__/memory-storage";

function renderNav() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProjectProvider>
        <MemoryRouter>
          <Nav />
        </MemoryRouter>
      </ProjectProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  stubMemoryLocalStorage();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ projects: [] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Nav — Books link", () => {
  it("shows Books beside the other links, in the desktop and mobile menus, for signed-in users", () => {
    mockUseAuth.mockReturnValue({
      user: { userId: "u1", username: "peter", token: "t", expiresAt: "2999-01-01T00:00:00.000Z" },
      sessionExpired: false,
      logout: vi.fn(),
    });
    renderNav();
    const desktop = screen.getAllByRole("link", { name: "Books" });
    expect(desktop).toHaveLength(1);
    expect(desktop[0]!.getAttribute("href")).toBe("/books");

    fireEvent.click(screen.getByRole("button", { name: "Toggle navigation menu" }));
    const both = screen.getAllByRole("link", { name: "Books" });
    expect(both).toHaveLength(2);
    both.forEach((l) => expect(l.getAttribute("href")).toBe("/books"));
  });

  it("hides Books while signed out", () => {
    mockUseAuth.mockReturnValue({ user: null, sessionExpired: false, logout: vi.fn() });
    renderNav();
    expect(screen.queryByRole("link", { name: "Books" })).toBeNull();
  });
});
