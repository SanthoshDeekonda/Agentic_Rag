from dotenv import load_dotenv
import uvicorn
load_dotenv()

# from AgenticWorkflow.graph import app

if __name__ == "__main__":
    # result = app.invoke(input={"question": "What is the latest rule passed by the RBI"})
    # for key, value in result.items():
    #     print(f"key:= {key}\nValue:= {value}\n")

    uvicorn.run("backend.api:Api", host="0.0.0.0", port=8000, reload=True)