import { createClient } from "redis";
import RedisMock from "ioredis-mock";

export async function getRedisClient() {
    let client;
    if (client) return client;

    const useMock = process.env.USE_REDIS_MOCK === "true";

    if (useMock) {
        console.log(" Using in-memory Redis mock");
        client = new RedisMock();
        return client;
    }

    try {
        client = createClient({
            url: process.env.REDIS_URL || "redis://localhost:6379"
        });

        client.on("error", (err) => console.error(" Redis Error:", err));
        await client.connect();
        console.log(" Connected to Redis real instance");
    } catch (err) {
        console.warn(" Falling back to Redis mock:", err.message);
        client = new RedisMock();
    }

    return client;
}
