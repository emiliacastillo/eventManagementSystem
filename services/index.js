
import 'dotenv/config';
import Fastify from 'fastify';
import listenMock from '../mock-server/index.js';
import { HttpClient } from './http.js';
import { TokenBucket } from './rateLimiter.js';

const fastify = Fastify({ logger: true });

// Swagger
import swagger from '@fastify/swagger';
import swaggerUI from '@fastify/swagger-ui';

await fastify.register(swagger, {
  openapi: {
    info: { title: 'Event API', version: '1.0.0' },
    tags: [
      { name: 'Health', description: 'Service health & meta' },
      { name: 'Users', description: 'Users data' },
      { name: 'Events', description: 'Events data' },
      { name: 'Internal', description: 'Diagnostics & internals' }
    ]
  }
});
await fastify.register(swaggerUI, { routePrefix: '/docs' });
fastify.addSchema({
  $id: 'Event',
  type: 'object',
  required: ['id', 'name', 'userId', 'details'],
  additionalProperties: false,
  properties: {
    id:      { type: 'number', description: 'Event numeric identifier', examples: [1, 2, 3] },
    name:    { type: 'string', description: 'Event name', examples: ['Event 1', 'Event 4'] },
    userId:  { type: 'number', description: 'Owner user id', examples: [1, 3] },
    details: { type: 'string', description: 'Event details', examples: ['This is the first event'] }
  }
});

fastify.addSchema({
  $id: 'User',
  type: 'object',
  required: ['userName', 'id', 'email', 'events'],
  additionalProperties: false,
  properties: {
    userName: { type: 'string', description: 'Username', examples: ['user1', 'user2'] },
    id:       { type: 'number', description: 'User numeric identifier', examples: [1, 2, 3] },
    email:    { type: 'string', description: 'Email address', examples: ['hello@gmail.com'] },
    events:   {
      type: 'array',
      description: 'List of event ids associated to the user',
      items: {
        oneOf: [
          { type: 'string', examples: ['event-1', 'event-3'] },
          { type: 'number', examples: [1] }
        ]
      }
    }
  }
});

/* -------------------------- Clients & Guards ------------------------ */
const http = new HttpClient({});
const addEventBucket = new TokenBucket({ capacity: 10, refillRatePerSec: 2 });

/* ------------------------------ Routes ------------------------------ */

// Health
fastify.get('/health', {
  schema: {
    tags: ['Health'],
    description: 'Health check for the service',
    response: {
      200: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', examples: [true] },
          ts: { type: 'number', description: 'Unix ms timestamp', examples: [1731456789012] }
        }
      }
    }
  }
}, async (_req, reply) => {
  reply.send({ ok: true, ts: Date.now() });
});

// Users: GET /getUsers -> array<User>
fastify.get('/getUsers', {
  schema: {
    tags: ['Users'],
    description: 'Return list of users (proxied to upstream mock)',
    response: {
      200: {
        type: 'array',
        items: { $ref: 'User#' }
      }
    }
  }
}, async (_request, reply) => {
  const resp = await http.request('http://event.com/getUsers');
  const data = await resp.json();
  reply.send(data);
});

// Events: GET /getEvents -> array<Event>
fastify.get('/getEvents', {
  schema: {
    tags: ['Events'],
    description: 'Return all events (proxied to upstream mock)',
    response: {
      200: {
        type: 'array',
        items: { $ref: 'Event#' }
      }
    }
  }
}, async (_request, reply) => {
  const resp = await http.request('http://event.com/getEvents');
  const data = await resp.json();
  reply.send(data);
});

// helper: concurrency control
async function mapWithConcurrency(ids, mapper, concurrency = 10) {
  const results = new Array(ids.length);
  let i = 0, inFlight = 0;
  return await new Promise((resolve, reject) => {
    const next = () => {
      while (inFlight < concurrency && i < ids.length) {
        const idx = i++; inFlight++;
        Promise.resolve(mapper(ids[idx], idx))
          .then(v => { results[idx] = v; })
          .catch(reject)
          .finally(() => {
            inFlight--;
            if (results.filter(x => x !== undefined).length === ids.length) resolve(results);
            else next();
          });
      }
    };
    next();
  });
}

// Events: GET /getEventsByUserId/:id -> array<Event> (empty [] if none)
fastify.get('/getEventsByUserId/:id', {
  schema: {
    tags: ['Events'],
    description: 'Get all events assigned to a specific user ID',
    params: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'number', description: 'User ID (numeric)', examples: [1, 2, 3] }
      },
      required: ['id']
    },
    response: {
      200: {
        description: 'Events for the user (empty array if none)',
        type: 'array',
        items: { $ref: 'Event#' }
      }
    }
  }
}, async (request, reply) => {
  const userResp = await http.request('http://event.com/getUserById/' + request.params.id);
  const userData = await userResp.json();
  const userEvents = userData?.events || [];
  if (!Array.isArray(userEvents) || userEvents.length === 0) { return reply.send([]); }
  const uniq = Array.from(new Set(userEvents));
  const events = await mapWithConcurrency(uniq, async (eid) => {
    const r = await http.request('http://event.com/getEventById/' + eid);
    return r.json();
  }, 10);
  reply.send(events);
});

// Events: POST /addEvent -> { success: true } ó 503 con error
fastify.post('/addEvent',{
  schema: {
    tags: ['Events'],
    description: 'Add/schedule a new event (rate-limited; upstream has circuit breaker / retry)',
    body: {
      type: 'object',
      required: ['id', 'name', 'userId', 'details'],
      additionalProperties: false,
      properties: {
        id:      { type: 'number', description: 'Event numeric identifier', examples: [1, 2, 3] },
        name:    { type: 'string', description: 'Event name', examples: ['Event 1', 'Event 4'] },
        userId:  { type: 'number', description: 'Owner user id', examples: [1, 3] },
        details: { type: 'string', description: 'Event details', examples: ['This is the first event'] }
      }
    },
    response: {
      201: {
        description: 'Created - mock returns success:true',
        type: 'object',
        additionalProperties: false,
        properties: {
          success: { type: 'boolean', examples: [true] }
        }
      },
      429: {
        description: 'Local rate limit exceeded',
        type: 'object',
        additionalProperties: true,
        properties: {
          message: { type: 'string', examples: ['Rate limit: too many addEvent requests, try later'] }
        }
      },
      502: { 
        description: 'Upstream failure (non-circuit)' ,
        type: 'object',
        additionalProperties: true,
        properties: {
          message: { type: 'string', examples: ['Failed to add event'] },
          reason:  { type: 'string', examples: ['Upstream unavailable (circuit OPEN)'] },
          circuit: {
            type: 'object',
            additionalProperties: true,
            properties: {
              state:         { type: 'string', examples: ['OPEN'] },
              failures:      { type: 'number', examples: [3] },
              nextAttemptAt: { type: 'number', examples: [1731456790000] },
              windowMs:      { type: 'number', examples: [30000] }
            }
          }
        }
      },
      503: {
        description: 'Circuit open (upstream unavailable)',
        type: 'object',
        additionalProperties: true,
        properties: {
          message: { type: 'string', examples: ['Failed to add event'] },
          reason:  { type: 'string', examples: ['Upstream unavailable (circuit OPEN)'] },
          circuit: {
            type: 'object',
            additionalProperties: true,
            properties: {
              state:         { type: 'string', examples: ['OPEN'] },
              failures:      { type: 'number', examples: [3] },
              nextAttemptAt: { type: 'number', examples: [1731456790000] },
              windowMs:      { type: 'number', examples: [30000] }
            }
          }
        }
      }
    }
  }
}, async (request, reply) => {
  if (!addEventBucket.tryRemove(1)) {
    return reply.code(429).send({ message: 'Rate limit: too many addEvent requests, try later' });
  }
  try {
    const payload = { id: Date.now(), ...request.body };
    const resp = await http.request('http://event.com/addEvent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, { retries: 2, baseDelayMs: 400, maxDelayMs: 2000 });
    const data = await resp.json();
    reply.code(201).send(data);
  } catch (err) {
    const status = err.statusCode == 503 ? 503 : 502;
    reply.code(status).send({ message: 'Failed to add event', reason: err.message, circuit: http.circuitStatus() });
  }
});

// Internal: circuit state
fastify.get('/_internal/circuit', {
  schema: {
    tags: ['Internal'],
    description: 'Inspect circuit breaker current status',
    response: {
      200: {
        type: 'object',
        additionalProperties: false,
        properties: {
          circuit: {
            type: 'object',
            additionalProperties: false,
            properties: {
              state:         { type: 'string', examples: ['CLOSED'] },
              failures:      { type: 'number', examples: [0] },
              nextAttemptAt: { type: 'number', examples: [0] },
              windowMs:      { type: 'number', examples: [30000] }
            }
          }
        }
      }
    }
  }
}, async (_req, reply) => {
  reply.send({ circuit: http.circuitStatus() });
});

/* ------------------------------- Startup ------------------------------- */

export { fastify };

if (process.env.NODE_ENV !== 'test') {
  fastify.listen({ port: 3000 }, (err, address) => {
    listenMock();
    if (err) { fastify.log.error(err); process.exit(1); }
    fastify.log.info(`Server listening at ${address}`);
  });
}