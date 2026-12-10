"use client";

import { createAuthClient } from "better-auth/react";

// Relative, same-origin calls; session cookies remain HttpOnly.
export const authClient = createAuthClient();
