import { App, type WebSocket } from 'uWebSockets.js';
import qs from 'node:querystring';
import { connectDB } from './database/index';

interface RobotUserData {
  robotId: string | undefined;
}

type DashboardUserData = Record<string, never>;

const PORT = Number(process.env.PORT) || 8080;

const app = App().ws<RobotUserData>('/robots', {
  // Robot WebSocket connection handler
  message: async (ws, message) => {
    try {
      const data = JSON.parse(Buffer.from(message).toString());
      console.log(`Received data from ${ws.getUserData().robotId}:`, data);
    } catch (error) {
      console.error('Error processing robot message:', error);
    }
  },

  open: (ws) => {
    console.log(`Robot ${ws.getUserData().robotId} connected`);
  },

  upgrade: (res, req, context) => {
    const upgradeAborted = { aborted: false };
    const secWebSocketKey = req.getHeader('sec-websocket-key');
    const secWebSocketProtocol = req.getHeader('sec-websocket-protocol');
    const secWebSocketExtensions = req.getHeader('sec-websocket-extensions');
    const query = qs.parse(req.getQuery() ?? '');
    const robotId = Array.isArray(query.robotId) ? query.robotId[0] : query.robotId;

    setTimeout(async () => {
      if (upgradeAborted.aborted) return;
      res.cork(async () => {
        res.upgrade<RobotUserData>(
          {
            robotId,
          },
          secWebSocketKey,
          secWebSocketProtocol,
          secWebSocketExtensions,
          context
        );
      });
    }, 300);

    res.onAborted(() => {
      upgradeAborted.aborted = true;
    });
  },

  close: (ws: WebSocket<RobotUserData>) => {
    console.log(`Robot ${ws.getUserData().robotId} disconnected`);
  }
}).ws<DashboardUserData>('/dashboard', {
  message: (ws, message) => {
    try {
      const data = JSON.parse(Buffer.from(message).toString());
      // TODO: Handle dashboard-specific messages
      console.log('Dashboard message:', data);
    } catch (error) {
      console.error('Error processing dashboard message:', error);
    }
  },

  open: (ws) => {
    console.log('Dashboard client connected');
  },

  close: (ws, code, message) => {
    console.log('Dashboard client disconnected');
  }

}).listen(PORT, (token) => {
  if (token) {
    console.log(`🚀 Robot Fleet Server listening on port ${PORT}`);
  } else {
    console.log('❌ Failed to listen on port', PORT);
    process.exit(1);
  }
});

// Initialize database connection
connectDB().catch(console.error);

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n📛 Shutting down server...');
  process.exit(0);
});

export default app;
