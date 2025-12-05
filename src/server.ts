import express from "express";
import routes from "./routes/index.js";

const app = express();

app.use(express.json());
app.use("/api", routes);

app.listen(5000, () => console.log("Server running on 5000"));
