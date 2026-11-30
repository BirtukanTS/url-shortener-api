const errorResponse = {
  description: 'Error',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};

const secured = [{ bearerAuth: [] }];

const refreshBody = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['refreshToken'],
        properties: { refreshToken: { type: 'string' } },
      },
    },
  },
};

const credentialsBody = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', example: 'sara@example.com' },
          password: { type: 'string', minLength: 8, example: 'correct-horse-battery' },
        },
      },
    },
  },
};

const codeParam = { name: 'code', in: 'path', required: true, schema: { type: 'string' } };

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'URL Shortener API',
    version: '2.0.0',
    description:
      'Create short links, redirect visitors, and read click analytics. ' +
      'How it fits together: (1) register, (2) log in and copy the accessToken, (3) click "Authorize" and paste it, ' +
      '(4) now the endpoints with a lock icon work. Anyone, even without an account, can open a short link (Redirect).',
  },
  tags: [
    { name: 'Auth', description: 'STEP 1 and 2. Register, then log in to receive tokens. Everything with a lock icon needs the access token.' },
    { name: 'Links', description: 'STEP 3. Create and manage your own links. Needs a token (lock icon), except "Get link details", which is public.' },
    { name: 'Redirect', description: 'Public. Anyone can open a short link, no account needed.' },
    { name: 'System', description: 'Health check for monitoring.' },
  ],
  paths: {
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account',
        requestBody: credentialsBody,
        responses: {
          '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserResponse' } } } },
          '400': errorResponse,
          '409': errorResponse,
          '429': errorResponse,
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in and receive tokens',
        requestBody: credentialsBody,
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginResponse' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '429': errorResponse,
        },
      },
    },
    '/api/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Exchange a refresh token for a new token pair (the old refresh token stops working)',
        requestBody: refreshBody,
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Tokens' } } } },
          '401': errorResponse,
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Log out (revokes the refresh token)',
        requestBody: refreshBody,
        responses: { '204': { description: 'Logged out' } },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current user',
        security: secured,
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserResponse' } } } },
          '401': errorResponse,
        },
      },
    },
    '/api/links': {
      post: {
        tags: ['Links'],
        summary: 'Create a short link (you become its owner)',
        security: secured,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['url'],
                properties: {
                  url: { type: 'string', example: 'https://example.com/some/very/long/path' },
                  customCode: { type: 'string', example: 'my-link' },
                  expiresAt: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '#/components/schemas/Link' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '409': errorResponse,
          '429': errorResponse,
        },
      },
      get: {
        tags: ['Links'],
        summary: 'List your links, newest first (cursor pagination)',
        security: secured,
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          { name: 'cursor', in: 'query', description: 'The nextCursor value from the previous page', schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/LinkPage' } } } },
          '400': errorResponse,
          '401': errorResponse,
        },
      },
    },
    '/api/links/{code}': {
      parameters: [codeParam],
      get: {
        tags: ['Links'],
        summary: 'Get link details (public)',
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Link' } } } },
          '404': errorResponse,
        },
      },
      delete: {
        tags: ['Links'],
        summary: 'Delete a link and its click history (owner or admin)',
        security: secured,
        responses: { '204': { description: 'Deleted' }, '401': errorResponse, '403': errorResponse, '404': errorResponse },
      },
    },
    '/api/links/{code}/stats': {
      parameters: [codeParam],
      get: {
        tags: ['Links'],
        summary: 'Click analytics (owner or admin)',
        security: secured,
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Stats' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
        },
      },
    },
    '/{code}': {
      parameters: [codeParam],
      get: {
        tags: ['Redirect'],
        summary: 'Redirect to the original URL (counts a click, public)',
        responses: { '302': { description: 'Redirect to the original URL' }, '404': errorResponse, '410': errorResponse },
      },
    },
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check (also verifies the database connection)',
        responses: { '200': { description: 'OK' }, '503': { description: 'Database unavailable' } },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      User: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          email: { type: 'string' },
          role: { type: 'string', enum: ['user', 'admin'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      UserResponse: { type: 'object', properties: { user: { $ref: '#/components/schemas/User' } } },
      Tokens: {
        type: 'object',
        properties: {
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
          tokenType: { type: 'string', example: 'Bearer' },
          expiresIn: { type: 'integer', description: 'Seconds until the access token expires', example: 900 },
        },
      },
      LoginResponse: {
        type: 'object',
        properties: {
          user: { $ref: '#/components/schemas/User' },
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
          tokenType: { type: 'string', example: 'Bearer' },
          expiresIn: { type: 'integer', example: 900 },
        },
      },
      Link: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          shortUrl: { type: 'string' },
          originalUrl: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time', nullable: true },
          clickCount: { type: 'integer' },
        },
      },
      LinkPage: {
        type: 'object',
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Link' } },
          nextCursor: { type: 'string', nullable: true },
        },
      },
      Stats: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          originalUrl: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time', nullable: true },
          totalClicks: { type: 'integer' },
          clicksByDay: {
            type: 'array',
            items: { type: 'object', properties: { date: { type: 'string', example: '2026-11-28' }, clicks: { type: 'integer' } } },
          },
          topReferrers: {
            type: 'array',
            items: { type: 'object', properties: { referrer: { type: 'string', example: 'news.example.org' }, clicks: { type: 'integer' } } },
          },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
    },
  },
};
