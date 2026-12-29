import { authServer } from '../server.ts'
import { testDatabase } from './database.ts'

authServer(testDatabase()).listen(3103, '127.0.0.1', () => {
  console.log('http://127.0.0.1:3103/login')
})
