import { PrismaClient } from "@prisma/client";
import type { Request, Response } from "express";

const prisma = new PrismaClient();

export async function search(req: Request, res: Response) {
  res.json(await prisma.$queryRawUnsafe(`SELECT * FROM posts WHERE title = '${req.query.q}'`));
}
