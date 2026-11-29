import crypto from "node:crypto";
import { asc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";

const CreateUserSchema = z.object({
  name: z.string().trim().min(1).max(40),
  avatarEmoji: z.string().trim().min(1).max(8).default("🍽️"),
  avatarColor: z.string().trim().min(4).max(20).default("#0ea5e9"),
  role: z.enum(["leader", "member"]).default("member"),
});

export async function GET() {
  const db = getDb();
  const list = db.select().from(users).orderBy(asc(users.createdAt)).all();
  return NextResponse.json({ users: list });
}

export async function POST(req: Request) {
  try {
    const body = CreateUserSchema.parse(await req.json());
    const db = getDb();
    const newUser = {
      id: crypto.randomUUID(),
      name: body.name,
      avatarEmoji: body.avatarEmoji,
      avatarColor: body.avatarColor,
      role: body.role,
      oidcSubject: null,
      oidcIssuer: null,
      email: null,
      createdAt: new Date().toISOString(),
    };
    db.insert(users).values(newUser).run();
    return NextResponse.json({ user: newUser }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create member" },
      { status: 400 }
    );
  }
}
