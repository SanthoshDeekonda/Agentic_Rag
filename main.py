from dotenv import load_dotenv

load_dotenv()

from AgenticWorkflow.graph import app

if __name__ == "__main__":
    result = app.invoke(input={"question": "What is the latest rule passed by the RBI"})
    for key, value in result.items():
        print(f"key:= {key}\nValue:= {value}\n")
