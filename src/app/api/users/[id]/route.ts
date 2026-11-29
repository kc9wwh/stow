import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";

const PatchUserSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  avatarEmoji: z.string().trim().min(1).max(8).optional(),
  avatarColor: z.string().trim().min(4).max(20).optional(),
  role: z.enum(["leader", "member"]).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = PatchUserSchema.parse(await req.json());
    const db = getDb();

    const existing = db.select().from(users).where(eq(users.id, id)).get();
    if (!existing) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }

    const updated = {
      name: body.name ?? existing.name,
      avatarEmoji: body.avatarEmoji ?? existing.avatarEmoji,
      avatarColor: body.avatarColor ?? existing.avatarColor,
      role: body.role ?? existing.role,
    };

    db.update(users).set(updated).where(eq(users.id, id)).run();
    return NextResponse.json({ user: { ...existing, ...updated } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update member" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const all = db.select().from(users).all();
  if (all.length <= 1) {
    return NextResponse.json(
      { error: "Cannot delete the last remaining household member" },
      { status: 400 }
    );
  }

  db.delete(users).where(eq(users.id, id)).run();
  return NextResponse.json({ ok: true });
}
