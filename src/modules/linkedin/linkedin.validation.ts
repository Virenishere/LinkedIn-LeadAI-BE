import { z } from "zod";

export const connectLinkedInSchema = z.object({
    username: z.string().min(3, "Username required"),
    password: z.string().min(3, "Password required"),
})

export type ConnectLinkedInInput = z.infer<typeof connectLinkedInSchema>;

